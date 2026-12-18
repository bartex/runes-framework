#!/usr/bin/env python3
"""Generate stochastic GRPO rollouts for Runes-1 RLVR on Hugging Face Jobs."""

from __future__ import annotations

import argparse
import json
import os
import re
import statistics
import time
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import torch
from huggingface_hub import HfApi, hf_hub_download
from huggingface_hub.errors import RepositoryNotFoundError
from peft import PeftModel
from transformers import AutoModelForImageTextToText, AutoTokenizer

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


def resolve_eos_ids(tokenizer: Any) -> list[int]:
    eos_ids: list[int] = []
    for stop_token in ("<|eot|>", "<|end_of_text|>"):
        token_id = tokenizer.convert_tokens_to_ids(stop_token)
        if isinstance(token_id, int) and token_id >= 0 and token_id not in eos_ids:
            eos_ids.append(token_id)
    return eos_ids


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Generate stochastic GRPO rollouts for Runes-1 RLVR"
    )
    parser.add_argument("--base-model", default="meta-models/Muse-Glimmer-30B")
    parser.add_argument("--adapter-repo", default="bartdarebel/runes-1-30b")
    parser.add_argument("--adapter-subdir", default="")
    parser.add_argument("--dataset-repo", default="bartdarebel/runes-1-dataset")
    parser.add_argument("--prompts-file", default="rlvr_prompts.jsonl")
    parser.add_argument("--local-prompts-file", default="")
    parser.add_argument("--output-repo", default="bartdarebel/runes-1-dataset")
    parser.add_argument("--output-repo-type", default="dataset")
    parser.add_argument("--output-subdir", default="grpo")
    parser.add_argument("--work-dir", default="/tmp/runes-grpo-rollout")
    parser.add_argument("--group-size", type=int, default=4)
    parser.add_argument("--temperature", type=float, default=0.7)
    parser.add_argument("--top-p", type=float, default=0.95)
    parser.add_argument("--max-new-tokens", type=int, default=1024)
    parser.add_argument("--batch-size", type=int, default=16)
    parser.add_argument("--save-every", type=int, default=200)
    parser.add_argument("--reasoning-strength", default="low")
    parser.add_argument("--no-push", action="store_true")
    args = parser.parse_args()
    if args.group_size < 1:
        parser.error("--group-size must be >= 1")
    if args.batch_size < 1:
        parser.error("--batch-size must be >= 1")
    if args.save_every < 1:
        parser.error("--save-every must be >= 1")
    if args.temperature <= 0:
        parser.error("--temperature must be > 0")
    if not 0.0 < args.top_p <= 1.0:
        parser.error("--top-p must be in (0, 1]")
    if args.max_new_tokens < 1:
        parser.error("--max-new-tokens must be >= 1")
    if args.output_repo_type not in {"dataset", "model"}:
        parser.error("--output-repo-type must be dataset or model")
    return args


def load_token() -> str:
    token = os.environ.get("HF_TOKEN") or os.environ.get("HUGGING_FACE_HUB_TOKEN") or ""
    if not token:
        raise SystemExit("HF_TOKEN is required inside the HF Job")
    return token


def load_jsonl(path: Path) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    with path.open("r", encoding="utf-8") as handle:
        for line in handle:
            if line.strip():
                rows.append(json.loads(line))
    return rows


def fetch_prompts(args: argparse.Namespace, token: str) -> Path:
    if args.local_prompts_file:
        path = Path(args.local_prompts_file)
        if not path.is_file():
            raise FileNotFoundError(f"Missing local prompts file: {path}")
        return path
    downloaded = hf_hub_download(
        repo_id=args.dataset_repo,
        filename=args.prompts_file,
        repo_type="dataset",
        token=token,
    )
    return Path(downloaded)


def ensure_private_repo(api: HfApi, repo_id: str, repo_type: str) -> None:
    try:
        info = api.repo_info(repo_id=repo_id, repo_type=repo_type)
    except RepositoryNotFoundError:
        info = None
    if info is None:
        api.create_repo(
            repo_id=repo_id, repo_type=repo_type, private=True, exist_ok=True
        )
        return
    if not getattr(info, "private", False):
        raise RuntimeError(
            f"Output repo {repo_id} exists and is public; refusing to push private rollouts there"
        )


def resolve_output_subdir(output_subdir: str) -> str:
    return output_subdir.strip("/")


def resolve_repo_file_path(output_subdir: str, filename: str) -> str:
    subdir = resolve_output_subdir(output_subdir)
    if not subdir:
        return filename
    return f"{subdir}/{filename}"


def should_upload_checkpoint(done: int, next_checkpoint: int, total: int) -> bool:
    return done >= next_checkpoint and done < total


def upload_rollout_checkpoint(
    api: HfApi,
    args: argparse.Namespace,
    raw_path: Path,
    *,
    done: int,
    total: int,
) -> None:
    api.upload_file(
        path_or_fileobj=str(raw_path),
        path_in_repo=resolve_repo_file_path(args.output_subdir, "raw_rollouts.jsonl"),
        repo_id=args.output_repo,
        repo_type=args.output_repo_type,
        commit_message=f"Checkpoint Runes-1 GRPO rollouts ({done}/{total})",
    )
    print(
        json.dumps(
            {
                "event": "rollout_checkpoint_uploaded",
                "done": done,
                "total": total,
                "repo": args.output_repo,
                "repo_type": args.output_repo_type,
            }
        ),
        flush=True,
    )


def build_prompt_texts(
    tokenizer: Any, prompts: list[dict[str, Any]], reasoning_strength: str
) -> list[str]:
    return [
        tokenizer.apply_chat_template(
            prompt["messages"],
            tokenize=False,
            add_generation_prompt=True,
            reasoning_strength=reasoning_strength,
        )
        for prompt in prompts
    ]


def build_rollout_tasks(prompt_count: int, group_size: int) -> list[tuple[int, int]]:
    tasks: list[tuple[int, int]] = []
    for prompt_index in range(prompt_count):
        for rollout_index in range(group_size):
            tasks.append((prompt_index, rollout_index))
    return tasks


def trim_completion_ids(
    token_ids: list[int], eos_ids: list[int], pad_token_id: int
) -> tuple[list[int], bool]:
    eos_set = set(eos_ids)
    trimmed: list[int] = []
    hit_eos = False
    for token_id in token_ids:
        if token_id in eos_set:
            trimmed.append(token_id)
            hit_eos = True
            break
        if token_id == pad_token_id:
            continue
        trimmed.append(token_id)
    return trimmed, hit_eos


def build_rollout_summary(
    rollouts: list[dict[str, Any]],
    args: argparse.Namespace,
    *,
    prompt_count: int,
    started_at: str,
    finished_at: str,
    gpu_name: str,
    torch_version: str,
    transformers_version: str,
    peft_version: str,
) -> dict[str, Any]:
    completion_counts = [row["completion_tokens"] for row in rollouts]
    latencies = [row["latency_ms"] for row in rollouts]
    speeds = [row["tokens_per_sec"] for row in rollouts if row["tokens_per_sec"] > 0]
    eos_count = sum(1 for row in rollouts if row.get("finish_reason") == "eos")
    return {
        "event": "rollout_finished",
        "base_model": args.base_model,
        "adapter_repo": args.adapter_repo,
        "adapter_subdir": args.adapter_subdir,
        "dataset_repo": args.dataset_repo,
        "prompts_file": args.prompts_file,
        "output_repo": args.output_repo,
        "output_subdir": resolve_output_subdir(args.output_subdir),
        "prompt_count": prompt_count,
        "group_size": args.group_size,
        "total_rollouts": len(rollouts),
        "temperature": args.temperature,
        "top_p": args.top_p,
        "max_new_tokens": args.max_new_tokens,
        "batch_size": args.batch_size,
        "save_every": args.save_every,
        "reasoning_strength": args.reasoning_strength,
        "started_at": started_at,
        "finished_at": finished_at,
        "mean_completion_tokens": round(statistics.mean(completion_counts), 1)
        if completion_counts
        else 0.0,
        "mean_latency_ms": round(statistics.mean(latencies), 1) if latencies else 0.0,
        "mean_tokens_per_sec": round(statistics.mean(speeds), 1) if speeds else 0.0,
        "eos_finish_rate": round(eos_count / len(rollouts), 4) if rollouts else 0.0,
        "gpu": gpu_name,
        "torch_version": torch_version,
        "transformers_version": transformers_version,
        "peft_version": peft_version,
    }


def generate_rollouts(
    model: Any,
    tokenizer: Any,
    prompt_texts: list[str],
    prompts: list[dict[str, Any]],
    args: argparse.Namespace,
    device: torch.device,
    out_dir: Path,
    checkpoint_fn: Any = None,
) -> list[dict[str, Any]]:
    eos_ids = resolve_eos_ids(tokenizer)
    pad_token_id = int(tokenizer.pad_token_id)
    tasks = build_rollout_tasks(len(prompts), args.group_size)
    out_dir.mkdir(parents=True, exist_ok=True)
    raw_path = out_dir / "raw_rollouts.jsonl"
    rollouts: list[dict[str, Any]] = []
    next_checkpoint = args.save_every

    with raw_path.open("w", encoding="utf-8") as raw_file:
        for start_index in range(0, len(tasks), args.batch_size):
            batch_tasks = tasks[start_index : start_index + args.batch_size]
            texts = [prompt_texts[prompt_index] for prompt_index, _ in batch_tasks]
            encoded = tokenizer(
                texts,
                add_special_tokens=False,
                padding=True,
                return_tensors="pt",
            )
            input_ids = encoded.input_ids.to(device)
            attention_mask = encoded.attention_mask.to(device)
            prompt_width = int(input_ids.shape[1])

            torch.cuda.synchronize()
            started = time.perf_counter()
            with torch.inference_mode():
                output_ids = model.generate(
                    input_ids=input_ids,
                    attention_mask=attention_mask,
                    max_new_tokens=args.max_new_tokens,
                    do_sample=True,
                    temperature=args.temperature,
                    top_p=args.top_p,
                    eos_token_id=eos_ids or None,
                    pad_token_id=pad_token_id,
                )
            torch.cuda.synchronize()
            elapsed_ms = (time.perf_counter() - started) * 1000.0
            generated = output_ids[:, prompt_width:]

            for row_index, (prompt_index, rollout_index) in enumerate(batch_tasks):
                token_ids = [int(value) for value in generated[row_index].tolist()]
                trimmed, hit_eos = trim_completion_ids(token_ids, eos_ids, pad_token_id)
                raw_output = tokenizer.decode(trimmed, skip_special_tokens=False)
                cleaned_output = clean_output(raw_output)
                prompt_row = prompts[prompt_index]
                completion_tokens = len(trimmed)
                tokens_per_sec = (
                    completion_tokens / (elapsed_ms / 1000.0) if elapsed_ms > 0 else 0.0
                )
                record = {
                    "id": prompt_row["id"],
                    "domain": prompt_row.get("domain"),
                    "tier": prompt_row.get("tier"),
                    "rollout_index": rollout_index,
                    "raw_output": raw_output,
                    "cleaned_output": cleaned_output,
                    "completion_tokens": completion_tokens,
                    "latency_ms": round(elapsed_ms, 1),
                    "tokens_per_sec": round(tokens_per_sec, 1),
                    "finish_reason": "eos" if hit_eos else "max_tokens",
                }
                rollouts.append(record)
                raw_file.write(json.dumps(record, ensure_ascii=False) + "\n")
                raw_file.flush()

            print(
                json.dumps(
                    {
                        "event": "rollout_batch_done",
                        "done": min(start_index + args.batch_size, len(tasks)),
                        "total": len(tasks),
                        "elapsed_ms": round(elapsed_ms, 1),
                    }
                ),
                flush=True,
            )
            if checkpoint_fn is not None and should_upload_checkpoint(
                len(rollouts), next_checkpoint, len(tasks)
            ):
                raw_file.flush()
                checkpoint_fn(raw_path, len(rollouts), len(tasks))
                while next_checkpoint <= len(rollouts):
                    next_checkpoint += args.save_every
    return rollouts


def main() -> int:
    args = parse_args()
    token = load_token()
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    if device.type != "cuda":
        raise SystemExit(
            "No CUDA GPU detected; this script must run on a GPU flavor such as h200"
        )
    started_at = datetime.now(UTC).isoformat()

    prompts_path = fetch_prompts(args, token)
    prompts = load_jsonl(prompts_path)
    if not prompts:
        raise SystemExit("No RLVR prompts found")

    tokenizer = AutoTokenizer.from_pretrained(args.base_model, token=token)
    tokenizer.padding_side = "left"
    if tokenizer.pad_token_id is None:
        tokenizer.pad_token = tokenizer.eos_token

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
    )
    model = model.merge_and_unload()
    model.eval()

    prompt_texts = build_prompt_texts(tokenizer, prompts, args.reasoning_strength)
    out_dir = Path(args.work_dir) / "grpo"
    api: HfApi | None = None
    checkpoint_fn = None
    if not args.no_push:
        api = HfApi(token=token)
        ensure_private_repo(api, args.output_repo, args.output_repo_type)

        def checkpoint_fn(raw_path: Path, done: int, total: int) -> None:
            upload_rollout_checkpoint(
                api,
                args,
                raw_path,
                done=done,
                total=total,
            )

    rollouts = generate_rollouts(
        model,
        tokenizer,
        prompt_texts,
        prompts,
        args,
        device,
        out_dir,
        checkpoint_fn=checkpoint_fn,
    )
    summary = build_rollout_summary(
        rollouts,
        args,
        prompt_count=len(prompts),
        started_at=started_at,
        finished_at=datetime.now(UTC).isoformat(),
        gpu_name=torch.cuda.get_device_name(0),
        torch_version=torch.__version__,
        transformers_version=__import__("transformers").__version__,
        peft_version=__import__("peft").__version__,
    )
    (out_dir / "summary.json").write_text(
        json.dumps(summary, indent=2), encoding="utf-8"
    )
    print(json.dumps(summary), flush=True)

    if not args.no_push:
        if api is None:
            raise RuntimeError("HfApi client was not initialized for push")
        path_in_repo = resolve_output_subdir(args.output_subdir)
        api.upload_folder(
            folder_path=str(out_dir),
            repo_id=args.output_repo,
            repo_type=args.output_repo_type,
            path_in_repo=path_in_repo,
            commit_message="Add Runes-1 GRPO raw rollouts",
        )
        print(
            json.dumps(
                {
                    "event": "pushed",
                    "repo": args.output_repo,
                    "repo_type": args.output_repo_type,
                    "path_in_repo": path_in_repo,
                }
            ),
            flush=True,
        )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
