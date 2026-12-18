#!/usr/bin/env python3
"""Offline GRPO + immediate runes-bench eval on Hugging Face Jobs (Muse Glimmer 30B, LoRA rank 16)."""

from __future__ import annotations

import argparse
import json
import math
import os
import re
import statistics
import time
from datetime import UTC, datetime
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import torch
from huggingface_hub import HfApi, hf_hub_download
from huggingface_hub.errors import RepositoryNotFoundError
from peft import PeftModel
from torch.nn import functional
from torch.utils.data import DataLoader, Dataset
from transformers import (
    AutoModelForImageTextToText,
    AutoTokenizer,
    get_cosine_schedule_with_warmup,
)

REASONING_CHANNEL_RE = re.compile(
    r"(?:<\|start\|>)?\s*(?:assistant\s+)?to=self\s*<\|message\|>.*?<\|eom\|>",
    re.DOTALL,
)
ASSISTANT_HEADER_RE = re.compile(
    r"^\s*(?:<\|start\|>)?\s*(?:assistant\s+)?to=(?:user|self)\s*<\|message\|>\s*"
)
THINK_RE = re.compile(r"<think>.*?</think>", re.DOTALL)
SPECIAL_TOKEN_RE = re.compile(r"<\|[^>]+\|>")


def clean_output(raw_output: str) -> str:
    text = REASONING_CHANNEL_RE.sub("", raw_output)
    text = THINK_RE.sub("", text)
    text = ASSISTANT_HEADER_RE.sub("", text)
    text = SPECIAL_TOKEN_RE.sub("", text)
    return text.strip()


def ensure_private_model_repo(api: HfApi, repo_id: str) -> None:
    try:
        info = api.repo_info(repo_id=repo_id, repo_type="model")
    except RepositoryNotFoundError:
        info = None
    if info is None:
        api.create_repo(repo_id=repo_id, repo_type="model", private=True, exist_ok=True)
        return
    if not getattr(info, "private", False):
        raise RuntimeError(
            f"Output repo {repo_id} exists and is public; refusing to push a private adapter there"
        )


def resolve_logging_steps(logging_steps: int, total_steps: int) -> int:
    if total_steps <= 10:
        return 1
    return logging_steps


def should_log_step(step: int, total_steps: int, logging_steps: int) -> bool:
    effective_steps = resolve_logging_steps(logging_steps, total_steps)
    return step % effective_steps == 0 or step == total_steps


def current_lr(scheduler: Any) -> float:
    return float(scheduler.get_last_lr()[0])


def save_adapter(model: Any, tokenizer: Any, out_dir: Path) -> None:
    model.save_pretrained(out_dir, save_only_model=True, save_embedding_layers=False)
    tokenizer.save_pretrained(out_dir)


def load_prompts(path: Path) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    with path.open("r", encoding="utf-8") as handle:
        for line in handle:
            if line.strip():
                rows.append(json.loads(line))
    return rows


def percentile(values: list[float], fraction: float) -> float:
    if not values:
        return 0.0
    ordered = sorted(values)
    index = min(len(ordered) - 1, max(0, int(fraction * (len(ordered) - 1))))
    return ordered[index]


def build_generation_prompt(
    tokenizer: Any, messages: list[dict[str, Any]], reasoning_strength: str
) -> str:
    return tokenizer.apply_chat_template(
        messages,
        tokenize=False,
        add_generation_prompt=True,
        reasoning_strength=reasoning_strength,
    )


def resolve_eos_ids(tokenizer: Any) -> list[int]:
    eos_ids: list[int] = []
    for stop_token in ("<|eot|>", "<|end_of_text|>"):
        token_id = tokenizer.convert_tokens_to_ids(stop_token)
        if isinstance(token_id, int) and token_id >= 0 and token_id not in eos_ids:
            eos_ids.append(token_id)
    return eos_ids


def generate_bench_outputs(
    model: Any,
    tokenizer: Any,
    prompts: list[dict[str, Any]],
    *,
    label: str,
    max_new_tokens: int,
    reasoning_strength: str,
    device: torch.device,
    out_dir: Path,
) -> list[dict[str, Any]]:
    model.eval()
    eos_ids = resolve_eos_ids(tokenizer)
    pad_token_id = int(tokenizer.pad_token_id)
    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    raw_path = out_dir / "raw_outputs.jsonl"
    results: list[dict[str, Any]] = []

    with raw_path.open("w", encoding="utf-8") as raw_file:
        for index, row in enumerate(prompts, start=1):
            prompt_text = build_generation_prompt(
                tokenizer, row["messages"], reasoning_strength
            )
            encoded = tokenizer(
                prompt_text, add_special_tokens=False, return_tensors="pt"
            )
            input_ids = encoded.input_ids.to(device)
            attention_mask = encoded.attention_mask.to(device)
            prompt_tokens = int(input_ids.shape[1])

            torch.cuda.synchronize()
            start = time.perf_counter()
            with torch.inference_mode():
                output_ids = model.generate(
                    input_ids=input_ids,
                    attention_mask=attention_mask,
                    max_new_tokens=max_new_tokens,
                    do_sample=False,
                    eos_token_id=eos_ids or None,
                    pad_token_id=pad_token_id,
                )
            torch.cuda.synchronize()
            elapsed_ms = (time.perf_counter() - start) * 1000.0

            generated_ids = output_ids[0][prompt_tokens:]
            completion_tokens = int(generated_ids.shape[0])
            raw_output = tokenizer.decode(generated_ids, skip_special_tokens=False)
            text_output = tokenizer.decode(generated_ids, skip_special_tokens=True)
            tokens_per_sec = (
                completion_tokens / (elapsed_ms / 1000.0) if elapsed_ms > 0 else 0.0
            )
            result = {
                "id": row["id"],
                "domain": row.get("domain"),
                "tier": row.get("tier"),
                "title": row.get("title"),
                "raw_output": raw_output,
                "cleaned_output": clean_output(raw_output),
                "text": text_output,
                "latency_ms": round(elapsed_ms, 1),
                "prompt_tokens": prompt_tokens,
                "completion_tokens": completion_tokens,
                "tokens_per_sec": round(tokens_per_sec, 1),
                "label": label,
            }
            results.append(result)
            raw_file.write(json.dumps(result, ensure_ascii=False) + "\n")
            raw_file.flush()
            print(
                json.dumps(
                    {
                        "event": "scenario_done",
                        "index": index,
                        "total": len(prompts),
                        "id": result["id"],
                        "latency_ms": result["latency_ms"],
                        "completion_tokens": completion_tokens,
                        "tokens_per_sec": result["tokens_per_sec"],
                    }
                ),
                flush=True,
            )
    return results


def build_eval_summary(
    results: list[dict[str, Any]],
    args: argparse.Namespace,
    *,
    adapter_name: str,
    started_at: str,
    finished_at: str,
    gpu_name: str,
    torch_version: str,
    transformers_version: str,
    peft_version: str,
) -> dict[str, Any]:
    latencies = [item["latency_ms"] for item in results]
    speeds = [item["tokens_per_sec"] for item in results if item["tokens_per_sec"] > 0]
    completion_counts = [item["completion_tokens"] for item in results]
    return {
        "label": args.label,
        "base_model": args.base_model,
        "adapter": adapter_name,
        "prompts_repo": args.prompts_repo,
        "prompts_file": args.prompts_file,
        "reasoning_strength": args.reasoning_strength,
        "max_new_tokens": args.max_new_tokens,
        "started_at": started_at,
        "finished_at": finished_at,
        "total_scenarios": len(results),
        "mean_latency_ms": round(statistics.mean(latencies), 1) if latencies else 0.0,
        "p50_latency_ms": round(statistics.median(latencies), 1) if latencies else 0.0,
        "p95_latency_ms": round(percentile(latencies, 0.95), 1),
        "mean_tokens_per_sec": round(statistics.mean(speeds), 1) if speeds else 0.0,
        "avg_completion_tokens": round(statistics.mean(completion_counts), 1)
        if completion_counts
        else 0.0,
        "total_prompt_tokens": sum(item["prompt_tokens"] for item in results),
        "total_completion_tokens": sum(completion_counts),
        "gpu": gpu_name,
        "torch_version": torch_version,
        "transformers_version": transformers_version,
        "peft_version": peft_version,
        "output_repo": args.output_repo,
        "output_subdir": args.output_subdir,
    }


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Offline GRPO + runes-bench eval for Runes-1"
    )
    parser.add_argument("--base-model", default="meta-models/Muse-Glimmer-30B")
    parser.add_argument("--adapter-repo", default="bartdarebel/runes-1-30b")
    parser.add_argument("--adapter-subdir", default="")
    parser.add_argument("--dataset-repo", default="bartdarebel/runes-1-dataset")
    parser.add_argument("--dataset-file", default="grpo_scored.jsonl")
    parser.add_argument("--local-dataset-file", default="")
    parser.add_argument("--output-repo", default="bartdarebel/runes-1-30b")
    parser.add_argument("--output-subdir", default="grpo")
    parser.add_argument("--lora-output-repo", default="")
    parser.add_argument("--lora-output-subdir", default="grpo")
    parser.add_argument("--work-dir", default="/tmp/runes-1-30b-grpo")
    parser.add_argument("--learning-rate", type=float, default=4e-6)
    parser.add_argument("--epochs", type=int, default=2)
    parser.add_argument("--eff-batch-size", type=int, default=16)
    parser.add_argument("--micro-batch", type=int, default=2)
    parser.add_argument("--max-length", type=int, default=4096)
    parser.add_argument("--warmup-ratio", type=float, default=0.05)
    parser.add_argument("--grad-clip", type=float, default=1.0)
    parser.add_argument("--beta-kl", type=float, default=0.04)
    parser.add_argument("--clip-eps", type=float, default=0.2)
    parser.add_argument("--ref-batch-size", type=int, default=4)
    parser.add_argument("--max-steps", type=int, default=0)
    parser.add_argument("--logging-steps", type=int, default=10)
    parser.add_argument("--reasoning-strength", default="low")
    parser.add_argument("--eval-label", default="grpo")
    parser.add_argument("--eval-prompts-file", default="eval_bench_prompts.jsonl")
    parser.add_argument("--local-eval-prompts-file", default="")
    parser.add_argument("--eval-max-new-tokens", type=int, default=2048)
    parser.add_argument("--skip-eval", action="store_true")
    parser.add_argument("--no-push", action="store_true")
    args = parser.parse_args()
    if args.epochs < 1:
        parser.error("--epochs must be >= 1")
    if args.micro_batch < 1:
        parser.error("--micro-batch must be >= 1")
    if args.eff_batch_size % args.micro_batch != 0:
        parser.error("--eff-batch-size must be divisible by --micro-batch")
    if not 0.0 <= args.warmup_ratio < 1.0:
        parser.error("--warmup-ratio must be in [0, 1)")
    if args.beta_kl < 0:
        parser.error("--beta-kl must be >= 0")
    if args.clip_eps <= 0:
        parser.error("--clip-eps must be > 0")
    if args.max_steps < 0:
        parser.error("--max-steps must be >= 0")
    if args.ref_batch_size < 1:
        parser.error("--ref-batch-size must be >= 1")
    return args


def load_token() -> str:
    token = os.environ.get("HF_TOKEN") or os.environ.get("HUGGING_FACE_HUB_TOKEN") or ""
    if not token:
        raise SystemExit("HF_TOKEN is required inside the HF Job")
    return token


def fetch_dataset_file(args: argparse.Namespace, filename: str, token: str) -> Path:
    if args.local_dataset_file and filename == args.dataset_file:
        path = Path(args.local_dataset_file)
        if not path.is_file():
            raise FileNotFoundError(f"Missing local dataset file: {path}")
        return path
    downloaded = hf_hub_download(
        repo_id=args.dataset_repo,
        filename=filename,
        repo_type="dataset",
        token=token,
    )
    return Path(downloaded)


def fetch_eval_prompts(args: argparse.Namespace, token: str) -> Path:
    if args.local_eval_prompts_file:
        path = Path(args.local_eval_prompts_file)
        if not path.is_file():
            raise FileNotFoundError(f"Missing local eval prompts file: {path}")
        return path
    downloaded = hf_hub_download(
        repo_id=args.dataset_repo,
        filename=args.eval_prompts_file,
        repo_type="dataset",
        token=token,
    )
    return Path(downloaded)


def load_scored_rows(path: Path) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    with path.open("r", encoding="utf-8") as handle:
        for line_no, line in enumerate(handle, start=1):
            if not line.strip():
                continue
            row = json.loads(line)
            messages = row.get("messages")
            if (
                not isinstance(messages, list)
                or len(messages) < 3
                or messages[-1].get("role") != "assistant"
            ):
                raise ValueError(
                    f"{path}:{line_no}: expected system/user/assistant messages"
                )
            if "advantage" not in row:
                raise ValueError(f"{path}:{line_no}: missing advantage")
            rows.append(row)
    return rows


def encode_grpo_example(
    tokenizer: Any,
    messages: list[dict[str, Any]],
    advantage: float,
    reasoning_strength: str,
) -> dict[str, Any] | None:
    prompt_text = tokenizer.apply_chat_template(
        messages[:-1],
        tokenize=False,
        add_generation_prompt=True,
        reasoning_strength=reasoning_strength,
    )
    full_text = tokenizer.apply_chat_template(
        messages,
        tokenize=False,
        add_generation_prompt=False,
        reasoning_strength=reasoning_strength,
    )
    prompt_ids = tokenizer(prompt_text, add_special_tokens=False).input_ids
    full_ids = tokenizer(full_text, add_special_tokens=False).input_ids
    if full_ids[: len(prompt_ids)] != prompt_ids:
        raise ValueError(
            "Prompt tokenization is not a prefix of the full conversation tokenization"
        )
    labels = [-100] * len(prompt_ids) + full_ids[len(prompt_ids) :]
    if all(label == -100 for label in labels):
        return None
    return {
        "input_ids": full_ids,
        "attention_mask": [1] * len(full_ids),
        "labels": labels,
        "advantage": float(advantage),
        "ref_logprobs": [0.0] * len(full_ids),
    }


class GRPODataset(Dataset):
    def __init__(self, examples: list[dict[str, Any]]) -> None:
        self.examples = examples

    def __len__(self) -> int:
        return len(self.examples)

    def __getitem__(self, index: int) -> dict[str, Any]:
        return self.examples[index]


def make_grpo_collator(pad_token_id: int):
    def collate(batch: list[dict[str, Any]]) -> dict[str, torch.Tensor]:
        max_len = max(len(item["input_ids"]) for item in batch)
        input_ids = []
        attention_mask = []
        labels = []
        ref_logprobs = []
        advantages = []
        for item in batch:
            pad_len = max_len - len(item["input_ids"])
            input_ids.append(item["input_ids"] + [pad_token_id] * pad_len)
            attention_mask.append(item["attention_mask"] + [0] * pad_len)
            labels.append(item["labels"] + [-100] * pad_len)
            ref_logprobs.append(item["ref_logprobs"] + [0.0] * pad_len)
            advantages.append(item["advantage"])
        return {
            "input_ids": torch.tensor(input_ids, dtype=torch.long),
            "attention_mask": torch.tensor(attention_mask, dtype=torch.long),
            "labels": torch.tensor(labels, dtype=torch.long),
            "ref_logprobs": torch.tensor(ref_logprobs, dtype=torch.float32),
            "advantages": torch.tensor(advantages, dtype=torch.float32),
        }

    return collate


def gather_completion_logprobs(
    logits: torch.Tensor, labels: torch.Tensor
) -> torch.Tensor:
    shift_logits = logits[..., :-1, :]
    shift_labels = labels[..., 1:]
    mask = shift_labels != -100
    selected_logits = shift_logits[mask].float()
    selected_labels = shift_labels[mask]
    log_probs = functional.log_softmax(selected_logits, dim=-1)
    return log_probs.gather(1, selected_labels.unsqueeze(1)).squeeze(1)


def compute_grpo_objective(
    cur_logprobs: torch.Tensor,
    ref_logprobs: torch.Tensor,
    advantages: torch.Tensor,
    beta_kl: float,
    clip_eps: float,
) -> tuple[torch.Tensor, dict[str, float]]:
    log_ratio = cur_logprobs - ref_logprobs
    ratio = torch.exp(log_ratio)
    clipped_ratio = torch.clamp(ratio, 1.0 - clip_eps, 1.0 + clip_eps)
    surrogate = torch.minimum(ratio * advantages, clipped_ratio * advantages)
    kl = torch.exp(ref_logprobs - cur_logprobs) - (ref_logprobs - cur_logprobs) - 1.0
    per_token_loss = -surrogate + beta_kl * kl
    stats = {
        "mean_ratio": float(ratio.mean().item()),
        "mean_kl": float(kl.mean().item()),
        "mean_advantage": float(advantages.mean().item()),
    }
    return per_token_loss.mean(), stats


def write_grpo_model_card(
    out_dir: Path, args: argparse.Namespace, summary: dict[str, Any]
) -> None:
    card = [
        "---",
        "base_model: meta-models/Muse-Glimmer-30B",
        "library_name: peft",
        "tags:",
        "- lora",
        "- runes",
        "- grpo",
        "- muse-glimmer",
        "---",
        "",
        "# Runes-1 GRPO (Muse Glimmer 30B + LoRA rank 16)",
        "",
        "Offline GRPO adapter trained from the Runes-1 SFT adapter with frozen reference log-probs.",
        "",
        f"- Base model: `{args.base_model}`",
        f"- Initial adapter: `{args.adapter_repo}`",
        f"- Dataset: `{args.dataset_repo}` ({args.dataset_file})",
        f"- GRPO: lr {args.learning_rate}, epochs {args.epochs}, beta_kl {args.beta_kl}, clip_eps {args.clip_eps}",
        "",
        "## Metrics",
        "",
        "```json",
        json.dumps(summary, indent=2),
        "```",
        "",
    ]
    (out_dir / "README.md").write_text("\n".join(card), encoding="utf-8")


def build_grpo_summary(
    args: argparse.Namespace, stats: dict[str, Any]
) -> dict[str, Any]:
    summary = {
        "event": "grpo_finished",
        "base_model": args.base_model,
        "adapter_repo": args.adapter_repo,
        "dataset_repo": args.dataset_repo,
        "dataset_file": args.dataset_file,
        "epochs": args.epochs,
        "learning_rate": args.learning_rate,
        "eff_batch_size": args.eff_batch_size,
        "micro_batch_size": args.micro_batch,
        "beta_kl": args.beta_kl,
        "clip_eps": args.clip_eps,
        "max_length": args.max_length,
        "output_repo": args.output_repo,
        "output_subdir": args.output_subdir,
        "lora_output_repo": args.lora_output_repo,
        "eval_label": args.eval_label,
    }
    summary.update(stats)
    return summary


def main() -> int:
    args = parse_args()
    token = load_token()
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    if device.type != "cuda":
        raise SystemExit(
            "No CUDA GPU detected; this script must run on a GPU flavor such as h200"
        )
    torch.manual_seed(42)
    torch.cuda.reset_peak_memory_stats()
    started_at = datetime.now(UTC).isoformat()
    start_time = time.time()

    dataset_path = fetch_dataset_file(args, args.dataset_file, token)
    scored_rows = load_scored_rows(dataset_path)
    if not scored_rows:
        raise SystemExit("No GRPO scored rows found")

    tokenizer = AutoTokenizer.from_pretrained(args.base_model, token=token)
    if tokenizer.pad_token_id is None:
        tokenizer.pad_token = tokenizer.eos_token
    pad_token_id = int(tokenizer.pad_token_id)

    examples: list[dict[str, Any]] = []
    skipped = 0
    for row in scored_rows:
        encoded = encode_grpo_example(
            tokenizer,
            row["messages"],
            float(row["advantage"]),
            args.reasoning_strength,
        )
        if encoded is None or len(encoded["input_ids"]) > args.max_length:
            skipped += 1
            continue
        examples.append(encoded)
    if not examples:
        raise SystemExit("No GRPO examples fit --max-length")

    model = AutoModelForImageTextToText.from_pretrained(
        args.base_model,
        token=token,
        dtype=torch.bfloat16,
        device_map="auto",
    )
    adapter_subdir = args.adapter_subdir.strip("/")
    model = PeftModel.from_pretrained(
        model,
        args.adapter_repo,
        subfolder=adapter_subdir or None,
        token=token,
        is_trainable=True,
    )
    model.config.use_cache = False
    model.gradient_checkpointing_enable(
        gradient_checkpointing_kwargs={"use_reentrant": False}
    )
    model.enable_input_require_grads()

    ref_loader = DataLoader(
        GRPODataset(examples),
        batch_size=args.ref_batch_size,
        shuffle=False,
        collate_fn=make_grpo_collator(pad_token_id),
        num_workers=0,
    )
    model.eval()
    ref_started = time.time()
    with torch.no_grad():
        offset = 0
        for batch in ref_loader:
            input_ids = batch["input_ids"].to(device)
            attention_mask = batch["attention_mask"].to(device)
            labels = batch["labels"]
            logits = model(input_ids=input_ids, attention_mask=attention_mask).logits
            for row_index in range(input_ids.shape[0]):
                row_labels = labels[row_index].to(logits.device)
                row_logprobs = gather_completion_logprobs(logits[row_index], row_labels)
                shift_mask = row_labels[1:] != -100
                target_positions = (
                    shift_mask.nonzero(as_tuple=False).squeeze(1) + 1
                ).tolist()
                ref_vector = [0.0] * len(examples[offset + row_index]["input_ids"])
                values = row_logprobs.detach().cpu().tolist()
                for position, value in zip(target_positions, values, strict=True):
                    ref_vector[position] = float(value)
                examples[offset + row_index]["ref_logprobs"] = ref_vector
            offset += input_ids.shape[0]
    print(
        json.dumps(
            {
                "event": "ref_logprobs_ready",
                "examples": len(examples),
                "elapsed_s": round(time.time() - ref_started, 1),
            }
        ),
        flush=True,
    )

    trainable_parameters = [
        parameter for parameter in model.parameters() if parameter.requires_grad
    ]
    trainable_params = sum(parameter.numel() for parameter in trainable_parameters)
    if trainable_params == 0:
        raise SystemExit("No trainable LoRA parameters found in the adapter")

    steps_per_epoch = math.ceil(len(examples) / args.eff_batch_size)
    total_steps = steps_per_epoch * args.epochs
    if args.max_steps > 0:
        total_steps = min(total_steps, args.max_steps)
    grad_accum = args.eff_batch_size // args.micro_batch
    warmup_steps = int(total_steps * args.warmup_ratio)

    train_loader = DataLoader(
        GRPODataset(examples),
        batch_size=args.micro_batch,
        shuffle=True,
        generator=torch.Generator().manual_seed(42),
        collate_fn=make_grpo_collator(pad_token_id),
        num_workers=0,
    )
    optimizer = torch.optim.AdamW(
        trainable_parameters,
        lr=args.learning_rate,
        betas=(0.9, 0.95),
        weight_decay=0.0,
    )
    scheduler = get_cosine_schedule_with_warmup(
        optimizer, num_warmup_steps=warmup_steps, num_training_steps=total_steps
    )

    out_dir = Path(args.work_dir) / "grpo"
    out_dir.mkdir(parents=True, exist_ok=True)
    metrics_path = out_dir / "metrics.jsonl"
    metrics_path.write_text("", encoding="utf-8")

    def log_record(record: dict[str, Any]) -> None:
        with metrics_path.open("a", encoding="utf-8") as handle:
            handle.write(json.dumps(record) + "\n")
        print(json.dumps(record), flush=True)

    log_record(
        {
            "event": "grpo_started",
            "started_at": started_at,
            "base_model": args.base_model,
            "adapter_repo": args.adapter_repo,
            "dataset_file": args.dataset_file,
            "examples": len(examples),
            "skipped": skipped,
            "steps_per_epoch": steps_per_epoch,
            "total_steps": total_steps,
            "eff_batch_size": args.eff_batch_size,
            "micro_batch_size": args.micro_batch,
            "grad_accum": grad_accum,
            "learning_rate": args.learning_rate,
            "warmup_steps": warmup_steps,
            "beta_kl": args.beta_kl,
            "clip_eps": args.clip_eps,
            "trainable_params": trainable_params,
            "gpu": torch.cuda.get_device_name(0),
        }
    )

    model.train()
    global_step = 0
    stop_training = False
    for epoch in range(args.epochs):
        if stop_training:
            break
        epoch_loss = 0.0
        epoch_steps = 0
        optimizer.zero_grad(set_to_none=True)
        for micro_index, batch in enumerate(train_loader, start=1):
            input_ids = batch["input_ids"].to(device)
            attention_mask = batch["attention_mask"].to(device)
            labels = batch["labels"].to(device)
            ref_logprobs = batch["ref_logprobs"].to(device)
            advantages = batch["advantages"].to(device)
            outputs = model(input_ids=input_ids, attention_mask=attention_mask)
            mask = labels != -100
            if not bool(mask.any()):
                continue
            cur_logprobs = gather_completion_logprobs(outputs.logits, labels)
            ref_tokens = ref_logprobs[mask]
            advantage_tokens = advantages.unsqueeze(1).expand_as(labels)[mask].float()
            token_loss, objective_stats = compute_grpo_objective(
                cur_logprobs,
                ref_tokens,
                advantage_tokens,
                args.beta_kl,
                args.clip_eps,
            )
            loss = token_loss / grad_accum
            loss.backward()
            epoch_loss += float(token_loss.item())
            epoch_steps += 1
            if micro_index % grad_accum != 0:
                continue
            grad_norm = torch.nn.utils.clip_grad_norm_(
                trainable_parameters, max_norm=args.grad_clip
            )
            step_lr = current_lr(scheduler)
            optimizer.step()
            scheduler.step()
            optimizer.zero_grad(set_to_none=True)
            global_step += 1
            if should_log_step(global_step, total_steps, args.logging_steps):
                log_record(
                    {
                        "event": "step",
                        "step": global_step,
                        "total_steps": total_steps,
                        "epoch": epoch + 1,
                        "train_loss": round(epoch_loss / max(epoch_steps, 1), 4),
                        "lr": step_lr,
                        "grad_norm": round(float(grad_norm), 4),
                        **objective_stats,
                        "elapsed_s": round(time.time() - start_time, 1),
                    }
                )
            if args.max_steps > 0 and global_step >= args.max_steps:
                stop_training = True
                break
        save_adapter(model, tokenizer, out_dir)
        log_record(
            {
                "event": "epoch_finished",
                "epoch": epoch + 1,
                "mean_train_loss": round(epoch_loss / max(epoch_steps, 1), 4),
                "elapsed_s": round(time.time() - start_time, 1),
            }
        )

    summary_stats = {
        "examples": len(examples),
        "skipped": skipped,
        "steps_per_epoch": steps_per_epoch,
        "total_steps": total_steps,
        "warmup_steps": warmup_steps,
        "trainable_params": trainable_params,
        "duration_s": round(time.time() - start_time, 1),
        "peak_gpu_memory_gb": round(torch.cuda.max_memory_allocated() / 1e9, 2),
        "torch_version": torch.__version__,
        "transformers_version": __import__("transformers").__version__,
        "peft_version": __import__("peft").__version__,
        "finished_at": datetime.now(UTC).isoformat(),
    }
    summary = build_grpo_summary(args, summary_stats)
    (out_dir / "metrics.json").write_text(
        json.dumps(summary, indent=2), encoding="utf-8"
    )
    write_grpo_model_card(out_dir, args, summary)
    log_record(summary)

    if not args.no_push:
        api = HfApi(token=token)
        ensure_private_model_repo(api, args.output_repo)
        subdir = args.output_subdir.strip("/")
        api.upload_folder(
            folder_path=str(out_dir),
            repo_id=args.output_repo,
            repo_type="model",
            path_in_repo=subdir or None,
            commit_message=f"Add Runes-1 GRPO adapter ({args.epochs} epochs)",
        )
        if args.lora_output_repo:
            ensure_private_model_repo(api, args.lora_output_repo)
            lora_subdir = args.lora_output_subdir.strip("/")
            api.upload_folder(
                folder_path=str(out_dir),
                repo_id=args.lora_output_repo,
                repo_type="model",
                path_in_repo=lora_subdir or None,
                commit_message=f"Add Runes-1 GRPO LoRA ({args.epochs} epochs)",
            )

    if not args.skip_eval:
        eval_prompts_path = fetch_eval_prompts(args, token)
        eval_prompts = load_prompts(eval_prompts_path)
        model = model.merge_and_unload()
        eval_out_dir = Path(args.work_dir) / "bench" / args.eval_label
        eval_results = generate_bench_outputs(
            model,
            tokenizer,
            eval_prompts,
            label=args.eval_label,
            max_new_tokens=args.eval_max_new_tokens,
            reasoning_strength=args.reasoning_strength,
            device=device,
            out_dir=eval_out_dir,
        )
        eval_args = SimpleNamespace(
            label=args.eval_label,
            base_model=args.base_model,
            prompts_repo=args.dataset_repo,
            prompts_file=args.eval_prompts_file,
            reasoning_strength=args.reasoning_strength,
            max_new_tokens=args.eval_max_new_tokens,
            output_repo=args.output_repo,
            output_subdir=f"bench/{args.eval_label}",
        )
        eval_summary = build_eval_summary(
            eval_results,
            eval_args,
            adapter_name=f"{args.output_repo}/{args.output_subdir.strip('/')}",
            started_at=started_at,
            finished_at=datetime.now(UTC).isoformat(),
            gpu_name=torch.cuda.get_device_name(0),
            torch_version=torch.__version__,
            transformers_version=__import__("transformers").__version__,
            peft_version=__import__("peft").__version__,
        )
        (eval_out_dir / "summary.json").write_text(
            json.dumps(eval_summary, indent=2), encoding="utf-8"
        )
        print(json.dumps({"event": "eval_finished", **eval_summary}), flush=True)
        if not args.no_push:
            api = HfApi(token=token)
            ensure_private_model_repo(api, args.output_repo)
            api.upload_folder(
                folder_path=str(eval_out_dir),
                repo_id=args.output_repo,
                repo_type="model",
                path_in_repo=f"bench/{args.eval_label}",
                commit_message=f"Add runes-bench {args.eval_label} results",
            )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
