#!/usr/bin/env python3
"""Train Runes-1 LoRA SFT on Hugging Face Jobs (Muse Glimmer 30B, rank 16) and push the adapter privately.

Run inside an HF Job via `hf jobs uv run` (see launch_hf.py). Reads the private
dataset from `bartdarebel/runes-1-dataset`, trains a text-only LoRA adapter
(q/k/v/o/gate/up/down_proj, no embed_tokens or lm_head), and pushes the PEFT
adapter, tokenizer, metrics and model card to the private model repo.
"""

from __future__ import annotations

import argparse
import json
import math
import os
import time
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import torch
from huggingface_hub import HfApi, hf_hub_download
from huggingface_hub.errors import RepositoryNotFoundError
from peft import LoraConfig, get_peft_model
from torch.utils.data import DataLoader, Dataset
from transformers import (
    AutoModelForImageTextToText,
    AutoTokenizer,
    get_cosine_schedule_with_warmup,
)

DEFAULT_TARGET_MODULES = [
    "q_proj",
    "k_proj",
    "v_proj",
    "o_proj",
    "gate_proj",
    "up_proj",
    "down_proj",
]


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Train Runes-1 LoRA SFT on HF Jobs")
    parser.add_argument("--base-model", default="meta-models/Muse-Glimmer-30B")
    parser.add_argument("--dataset-repo", default="bartdarebel/runes-1-dataset")
    parser.add_argument("--dataset-file", default="sft_train.jsonl")
    parser.add_argument("--val-file", default="sft_val.jsonl")
    parser.add_argument("--local-dataset-dir", default="")
    parser.add_argument("--output-repo", default="bartdarebel/runes-1-30b")
    parser.add_argument("--output-subdir", default="")
    parser.add_argument("--work-dir", default="/tmp/runes-1-30b-sft")
    parser.add_argument("--lora-rank", type=int, default=16)
    parser.add_argument("--lora-alpha", type=int, default=32)
    parser.add_argument("--lora-dropout", type=float, default=0.05)
    parser.add_argument("--target-modules", default=",".join(DEFAULT_TARGET_MODULES))
    parser.add_argument("--learning-rate", type=float, default=6e-5)
    parser.add_argument("--epochs", type=int, default=2)
    parser.add_argument("--max-steps", type=int, default=0)
    parser.add_argument("--eff-batch-size", type=int, default=16)
    parser.add_argument(
        "--micro-batch",
        "--micro-batch-size",
        dest="micro_batch_size",
        type=int,
        default=2,
    )
    parser.add_argument("--max-length", type=int, default=4096)
    parser.add_argument("--warmup-ratio", type=float, default=0.05)
    parser.add_argument("--weight-decay", type=float, default=0.0)
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--logging-steps", type=int, default=10)
    parser.add_argument("--eval-steps", type=int, default=50)
    parser.add_argument("--val-samples", type=int, default=32)
    parser.add_argument("--no-push", action="store_true")
    args = parser.parse_args()
    if args.eff_batch_size % args.micro_batch_size != 0:
        parser.error("--eff-batch-size must be divisible by --micro-batch-size")
    if not 0.0 <= args.warmup_ratio < 1.0:
        parser.error("--warmup-ratio must be in [0, 1)")
    args.target_modules = [
        name.strip() for name in args.target_modules.split(",") if name.strip()
    ]
    if not args.target_modules:
        parser.error("--target-modules must not be empty")
    return args


def load_token() -> str:
    token = os.environ.get("HF_TOKEN") or os.environ.get("HUGGING_FACE_HUB_TOKEN") or ""
    if not token:
        raise SystemExit("HF_TOKEN is required inside the HF Job")
    return token


def fetch_dataset_file(args: argparse.Namespace, filename: str, token: str) -> Path:
    if args.local_dataset_dir:
        path = Path(args.local_dataset_dir) / filename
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


def load_rows(path: Path) -> list[dict[str, Any]]:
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
            rows.append(row)
    return rows


def encode_example(
    tokenizer: Any, messages: list[dict[str, Any]]
) -> dict[str, list[int]] | None:
    prompt_text = tokenizer.apply_chat_template(
        messages[:-1], tokenize=False, add_generation_prompt=True
    )
    full_text = tokenizer.apply_chat_template(
        messages, tokenize=False, add_generation_prompt=False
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
    }


class TokenizedDataset(Dataset):
    def __init__(self, examples: list[dict[str, list[int]]]) -> None:
        self.examples = examples

    def __len__(self) -> int:
        return len(self.examples)

    def __getitem__(self, index: int) -> dict[str, list[int]]:
        return self.examples[index]


def make_collator(pad_token_id: int):
    def collate(batch: list[dict[str, list[int]]]) -> dict[str, torch.Tensor]:
        max_len = max(len(item["input_ids"]) for item in batch)
        input_ids = []
        attention_mask = []
        labels = []
        for item in batch:
            pad_len = max_len - len(item["input_ids"])
            input_ids.append(item["input_ids"] + [pad_token_id] * pad_len)
            attention_mask.append(item["attention_mask"] + [0] * pad_len)
            labels.append(item["labels"] + [-100] * pad_len)
        return {
            "input_ids": torch.tensor(input_ids, dtype=torch.long),
            "attention_mask": torch.tensor(attention_mask, dtype=torch.long),
            "labels": torch.tensor(labels, dtype=torch.long),
        }

    return collate


def evaluate_loss(model: Any, val_loader: DataLoader, device: torch.device) -> float:
    model.eval()
    total_loss = 0.0
    total_tokens = 0
    with torch.no_grad():
        for batch in val_loader:
            batch = {key: value.to(device) for key, value in batch.items()}
            outputs = model(**batch)
            loss = outputs.loss
            token_count = int((batch["labels"] != -100).sum().item())
            total_loss += float(loss.item()) * token_count
            total_tokens += token_count
    model.train()
    if total_tokens == 0:
        return float("nan")
    return total_loss / total_tokens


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


def format_target_modules(target_modules: list[str] | str) -> str:
    if isinstance(target_modules, str):
        names = [name.strip() for name in target_modules.split(",") if name.strip()]
        return ", ".join(names)
    return ", ".join(target_modules)


def resolve_train_upload_path(output_subdir: str) -> str:
    return output_subdir.strip("/") if output_subdir else ""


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


def build_train_summary(
    args: argparse.Namespace, stats: dict[str, Any]
) -> dict[str, Any]:
    summary = {
        "event": "train_finished",
        "base_model": args.base_model,
        "dataset_repo": args.dataset_repo,
        "dataset_file": args.dataset_file,
        "val_file": args.val_file,
        "epochs": args.epochs,
        "max_steps": args.max_steps,
        "eff_batch_size": args.eff_batch_size,
        "micro_batch_size": args.micro_batch_size,
        "learning_rate": args.learning_rate,
        "lora_rank": args.lora_rank,
        "lora_alpha": args.lora_alpha,
        "lora_dropout": args.lora_dropout,
        "target_modules": args.target_modules,
        "max_length": args.max_length,
        "output_repo": args.output_repo,
    }
    summary.update(stats)
    return summary


def write_model_card(
    out_dir: Path, args: argparse.Namespace, summary: dict[str, Any]
) -> None:
    card = [
        "---",
        "base_model: meta-models/Muse-Glimmer-30B",
        "library_name: peft",
        "tags:",
        "- lora",
        "- runes",
        "- muse-glimmer",
        "---",
        "",
        "# Runes-1 (Muse Glimmer 30B + LoRA rank 16)",
        "",
        "Text-only LoRA adapter for the Runes Atomic Graph Diff compiler.",
        "",
        f"- Base model: `{args.base_model}`",
        f"- Dataset: `{args.dataset_repo}` ({args.dataset_file} + {args.val_file})",
        f"- LoRA: rank {args.lora_rank}, alpha {args.lora_alpha}, dropout {args.lora_dropout}",
        f"- Target modules: {format_target_modules(args.target_modules)}",
        (
            f"- Training: {args.epochs} epochs, eff batch {args.eff_batch_size}, lr {args.learning_rate} cosine, "
            f"warmup ratio {args.warmup_ratio}, max length {args.max_length}"
        ),
        "",
        "## Metrics",
        "",
        "```json",
        json.dumps(summary, indent=2),
        "```",
        "",
    ]
    (out_dir / "README.md").write_text("\n".join(card), encoding="utf-8")


def main() -> int:
    args = parse_args()
    token = load_token()
    torch.manual_seed(args.seed)
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    if device.type != "cuda":
        raise SystemExit(
            "No CUDA GPU detected; this script must run on a GPU flavor such as h200"
        )
    torch.cuda.reset_peak_memory_stats()

    started_at = datetime.now(UTC).isoformat()
    start_time = time.time()

    train_path = fetch_dataset_file(args, args.dataset_file, token)
    val_path = fetch_dataset_file(args, args.val_file, token)
    train_rows = load_rows(train_path)
    val_rows = load_rows(val_path)

    tokenizer = AutoTokenizer.from_pretrained(args.base_model, token=token)
    if tokenizer.pad_token_id is None:
        tokenizer.pad_token = tokenizer.eos_token
    pad_token_id = int(tokenizer.pad_token_id)

    train_examples = []
    skipped = 0
    for row in train_rows:
        encoded = encode_example(tokenizer, row["messages"])
        if encoded is None or len(encoded["input_ids"]) > args.max_length:
            skipped += 1
            continue
        train_examples.append(encoded)

    val_examples = []
    for row in val_rows[: args.val_samples]:
        encoded = encode_example(tokenizer, row["messages"])
        if encoded is None or len(encoded["input_ids"]) > args.max_length:
            continue
        val_examples.append(encoded)

    if not train_examples:
        raise SystemExit("No train examples fit --max-length")

    print(
        json.dumps(
            {
                "event": "data_ready",
                "train_rows": len(train_rows),
                "train_examples": len(train_examples),
                "skipped": skipped,
                "val_examples": len(val_examples),
                "max_tokens": max(len(item["input_ids"]) for item in train_examples),
                "total_train_tokens_per_epoch": sum(
                    len(item["input_ids"]) for item in train_examples
                ),
                "trained_tokens_per_epoch": sum(
                    sum(1 for label in item["labels"] if label != -100)
                    for item in train_examples
                ),
            }
        ),
        flush=True,
    )

    model = AutoModelForImageTextToText.from_pretrained(
        args.base_model,
        token=token,
        dtype=torch.bfloat16,
        device_map="auto",
    )
    model.config.use_cache = False
    model.gradient_checkpointing_enable(
        gradient_checkpointing_kwargs={"use_reentrant": False}
    )
    model.enable_input_require_grads()

    lora_config = LoraConfig(
        r=args.lora_rank,
        lora_alpha=args.lora_alpha,
        lora_dropout=args.lora_dropout,
        target_modules=args.target_modules,
        bias="none",
        task_type="CAUSAL_LM",
    )
    model = get_peft_model(model, lora_config)
    model.print_trainable_parameters()
    trainable_params = sum(
        parameter.numel() for parameter in model.parameters() if parameter.requires_grad
    )

    steps_per_epoch = math.ceil(len(train_examples) / args.eff_batch_size)
    total_steps = steps_per_epoch * args.epochs
    if args.max_steps > 0:
        total_steps = min(total_steps, args.max_steps)
    grad_accum = args.eff_batch_size // args.micro_batch_size
    warmup_steps = int(total_steps * args.warmup_ratio)

    train_loader = DataLoader(
        TokenizedDataset(train_examples),
        batch_size=args.micro_batch_size,
        shuffle=True,
        generator=torch.Generator().manual_seed(args.seed),
        collate_fn=make_collator(pad_token_id),
        num_workers=0,
    )
    val_loader = DataLoader(
        TokenizedDataset(val_examples),
        batch_size=args.micro_batch_size,
        shuffle=False,
        collate_fn=make_collator(pad_token_id),
        num_workers=0,
    )

    optimizer = torch.optim.AdamW(
        [parameter for parameter in model.parameters() if parameter.requires_grad],
        lr=args.learning_rate,
        betas=(0.9, 0.95),
        weight_decay=args.weight_decay,
    )
    scheduler = get_cosine_schedule_with_warmup(
        optimizer, num_warmup_steps=warmup_steps, num_training_steps=total_steps
    )

    out_dir = Path(args.work_dir) / "adapter"
    out_dir.mkdir(parents=True, exist_ok=True)
    metrics_path = out_dir / "metrics.jsonl"
    metrics_path.write_text("", encoding="utf-8")

    def log_record(record: dict[str, Any]) -> None:
        with metrics_path.open("a", encoding="utf-8") as handle:
            handle.write(json.dumps(record) + "\n")
        print(json.dumps(record), flush=True)

    log_record(
        {
            "event": "train_started",
            "started_at": started_at,
            "base_model": args.base_model,
            "lora_rank": args.lora_rank,
            "lora_alpha": args.lora_alpha,
            "lora_dropout": args.lora_dropout,
            "target_modules": args.target_modules,
            "trainable_params": trainable_params,
            "epochs": args.epochs,
            "max_steps": args.max_steps,
            "steps_per_epoch": steps_per_epoch,
            "total_steps": total_steps,
            "eff_batch_size": args.eff_batch_size,
            "micro_batch_size": args.micro_batch_size,
            "grad_accum": grad_accum,
            "learning_rate": args.learning_rate,
            "warmup_steps": warmup_steps,
            "max_length": args.max_length,
            "gpu": torch.cuda.get_device_name(0),
            "gpu_memory_gb": round(
                torch.cuda.get_device_properties(0).total_memory / 1e9, 1
            ),
        }
    )

    model.train()
    global_step = 0
    last_val_loss = None
    stop_training = False
    for epoch in range(args.epochs):
        if stop_training:
            break
        epoch_loss = 0.0
        epoch_steps = 0
        optimizer.zero_grad(set_to_none=True)
        for micro_index, batch in enumerate(train_loader, start=1):
            batch = {key: value.to(device) for key, value in batch.items()}
            outputs = model(**batch)
            loss = outputs.loss / grad_accum
            loss.backward()
            epoch_loss += float(loss.item()) * grad_accum
            epoch_steps += 1
            if micro_index % grad_accum != 0:
                continue
            grad_norm = torch.nn.utils.clip_grad_norm_(
                [
                    parameter
                    for parameter in model.parameters()
                    if parameter.requires_grad
                ],
                max_norm=1.0,
            )
            step_lr = current_lr(scheduler)
            optimizer.step()
            scheduler.step()
            optimizer.zero_grad(set_to_none=True)
            global_step += 1
            if should_log_step(global_step, total_steps, args.logging_steps):
                record = {
                    "event": "step",
                    "step": global_step,
                    "total_steps": total_steps,
                    "epoch": epoch + 1,
                    "train_loss": round(epoch_loss / epoch_steps, 4),
                    "lr": step_lr,
                    "grad_norm": round(float(grad_norm), 4),
                    "elapsed_s": round(time.time() - start_time, 1),
                }
                log_record(record)
            if val_examples and (
                global_step % args.eval_steps == 0 or global_step == total_steps
            ):
                last_val_loss = evaluate_loss(model, val_loader, device)
                log_record(
                    {
                        "event": "eval",
                        "step": global_step,
                        "epoch": epoch + 1,
                        "val_loss": round(last_val_loss, 4),
                        "val_examples": len(val_examples),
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

    duration_s = round(time.time() - start_time, 1)
    summary_stats = {
        "train_rows": len(train_rows),
        "train_examples": len(train_examples),
        "val_examples": len(val_examples),
        "total_steps": total_steps,
        "steps_per_epoch": steps_per_epoch,
        "warmup_steps": warmup_steps,
        "trainable_params": trainable_params,
        "final_val_loss": round(last_val_loss, 4)
        if last_val_loss is not None
        else None,
        "duration_s": duration_s,
        "peak_gpu_memory_gb": round(torch.cuda.max_memory_allocated() / 1e9, 2),
        "torch_version": torch.__version__,
        "transformers_version": __import__("transformers").__version__,
        "peft_version": __import__("peft").__version__,
        "finished_at": datetime.now(UTC).isoformat(),
    }
    summary = build_train_summary(args, summary_stats)
    (out_dir / "metrics.json").write_text(
        json.dumps(summary, indent=2), encoding="utf-8"
    )
    write_model_card(out_dir, args, summary)
    log_record(summary)

    if not args.no_push:
        api = HfApi(token=token)
        ensure_private_model_repo(api, args.output_repo)
        path_in_repo = resolve_train_upload_path(args.output_subdir)
        api.upload_folder(
            folder_path=str(out_dir),
            repo_id=args.output_repo,
            repo_type="model",
            path_in_repo=path_in_repo or None,
            commit_message=f"Train Runes-1 LoRA SFT ({args.epochs} epochs, rank {args.lora_rank})",
        )
        print(
            json.dumps(
                {
                    "event": "pushed",
                    "repo": args.output_repo,
                    "path_in_repo": path_in_repo or "/",
                }
            ),
            flush=True,
        )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
