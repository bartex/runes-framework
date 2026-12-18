#!/usr/bin/env python3
"""Merge Runes-1 LoRA into BF16 Muse Glimmer 30B and publish private BF16 + LoRA repos."""

from __future__ import annotations

import argparse
import json
import os
import shutil
import time
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import torch
from huggingface_hub import HfApi, hf_hub_download
from huggingface_hub.errors import EntryNotFoundError, RepositoryNotFoundError
from peft import PeftModel
from transformers import AutoModelForImageTextToText, AutoTokenizer

REQUIRED_ADAPTER_FILES = ["adapter_config.json", "adapter_model.safetensors"]
OPTIONAL_ADAPTER_FILES = ["README.md"]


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


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Merge Runes-1 LoRA into BF16 and publish private repos"
    )
    parser.add_argument("--base-model", default="meta-models/Muse-Glimmer-30B")
    parser.add_argument("--adapter-repo", default="bartdarebel/runes-1-30b")
    parser.add_argument("--adapter-subdir", default="")
    parser.add_argument("--merged-repo", default="bartdarebel/runes-1-30b")
    parser.add_argument("--lora-repo", default="bartdarebel/runes-1-30b-lora")
    parser.add_argument("--work-dir", default="/tmp/merged")
    parser.add_argument("--max-shard-size", default="5GB")
    parser.add_argument("--no-push", action="store_true")
    args = parser.parse_args()
    if not args.max_shard_size.strip():
        parser.error("--max-shard-size must not be empty")
    return args


def load_token() -> str:
    token = os.environ.get("HF_TOKEN") or os.environ.get("HUGGING_FACE_HUB_TOKEN") or ""
    if not token:
        raise SystemExit("HF_TOKEN is required inside the HF Job")
    return token


def resolve_adapter_prefix(adapter_subdir: str) -> str:
    subdir = adapter_subdir.strip("/")
    if not subdir:
        return ""
    return f"{subdir}/"


def prepare_lora_copy(
    adapter_repo: str,
    adapter_subdir: str,
    token: str,
    dest_dir: Path,
    *,
    download_fn: Any = hf_hub_download,
) -> list[str]:
    prefix = resolve_adapter_prefix(adapter_subdir)
    dest_dir.mkdir(parents=True, exist_ok=True)
    copied: list[str] = []
    for filename in REQUIRED_ADAPTER_FILES + OPTIONAL_ADAPTER_FILES:
        remote_name = f"{prefix}{filename}"
        try:
            source = download_fn(
                repo_id=adapter_repo,
                filename=remote_name,
                repo_type="model",
                token=token,
            )
        except EntryNotFoundError:
            if filename in REQUIRED_ADAPTER_FILES:
                raise
            continue
        shutil.copy2(source, dest_dir / filename)
        copied.append(filename)
    return copied


def save_merged_assets(
    model: Any,
    tokenizer: Any,
    merged_dir: Path,
    *,
    max_shard_size: str = "5GB",
) -> None:
    merged_dir.mkdir(parents=True, exist_ok=True)
    tokenizer.save_pretrained(merged_dir)
    chat_template = getattr(tokenizer, "chat_template", None)
    chat_template_path = merged_dir / "chat_template.jinja"
    if chat_template and not chat_template_path.exists():
        chat_template_path.write_text(str(chat_template), encoding="utf-8")
    generation_config = getattr(model, "generation_config", None)
    if generation_config is not None:
        generation_config.save_pretrained(merged_dir)
    generation_config_path = merged_dir / "generation_config.json"
    if not generation_config_path.exists():
        generation_config_path.write_text(
            json.dumps(
                {
                    "bos_token_id": getattr(tokenizer, "bos_token_id", None),
                    "eos_token_id": getattr(tokenizer, "eos_token_id", None),
                    "pad_token_id": getattr(tokenizer, "pad_token_id", None),
                },
                indent=2,
            ),
            encoding="utf-8",
        )
    model.save_pretrained(
        merged_dir,
        safe_serialization=True,
        max_shard_size=max_shard_size,
    )


def write_merged_model_card(
    out_dir: Path, args: argparse.Namespace, summary: dict[str, Any]
) -> None:
    card = [
        "---",
        "base_model: meta-models/Muse-Glimmer-30B",
        "library_name: transformers",
        "tags:",
        "- runes",
        "- grpo",
        "- muse-glimmer",
        "- text-generation",
        "---",
        "",
        "# Runes-1 (Muse Glimmer 30B + Runes-1 LoRA merged BF16)",
        "",
        "Standalone BF16 merged model for the Runes Atomic Graph Diff compiler.",
        "The LoRA adapter is published separately as a PEFT adapter repository.",
        "",
        f"- Base model: `{args.base_model}`",
        f"- Adapter source: `{args.adapter_repo}` (subdir `{args.adapter_subdir or '/'}`)",
        f"- LoRA adapter repo: `{args.lora_repo}`",
        "",
        "## Metrics",
        "",
        "```json",
        json.dumps(summary, indent=2),
        "```",
        "",
    ]
    (out_dir / "README.md").write_text("\n".join(card), encoding="utf-8")


def build_merge_summary(
    args: argparse.Namespace, stats: dict[str, Any]
) -> dict[str, Any]:
    summary = {
        "event": "merge_finished",
        "base_model": args.base_model,
        "adapter_repo": args.adapter_repo,
        "adapter_subdir": args.adapter_subdir,
        "merged_repo": args.merged_repo,
        "lora_repo": args.lora_repo,
        "max_shard_size": args.max_shard_size,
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
    started_at = datetime.now(UTC).isoformat()
    start_time = time.time()
    api = HfApi(token=token)
    if not args.no_push:
        ensure_private_model_repo(api, args.merged_repo)
        ensure_private_model_repo(api, args.lora_repo)

    work_dir = Path(args.work_dir)
    lora_dir = work_dir / "lora_adapter"
    copied = prepare_lora_copy(
        args.adapter_repo,
        args.adapter_subdir,
        token,
        lora_dir,
    )
    print(json.dumps({"event": "lora_copied", "files": copied}), flush=True)
    if not args.no_push:
        api.upload_folder(
            folder_path=str(lora_dir),
            repo_id=args.lora_repo,
            repo_type="model",
            commit_message="Upload clean Runes-1 LoRA adapter",
        )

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

    tokenizer = AutoTokenizer.from_pretrained(args.base_model, token=token)
    merged_dir = work_dir / "merged"
    save_merged_assets(
        model,
        tokenizer,
        merged_dir,
        max_shard_size=args.max_shard_size,
    )

    summary = build_merge_summary(
        args,
        {
            "started_at": started_at,
            "finished_at": datetime.now(UTC).isoformat(),
            "duration_s": round(time.time() - start_time, 1),
            "adapter_files": copied,
            "gpu": torch.cuda.get_device_name(0),
            "torch_version": torch.__version__,
            "transformers_version": __import__("transformers").__version__,
            "peft_version": __import__("peft").__version__,
        },
    )
    (merged_dir / "merge_summary.json").write_text(
        json.dumps(summary, indent=2), encoding="utf-8"
    )
    write_merged_model_card(merged_dir, args, summary)
    print(json.dumps(summary), flush=True)

    if not args.no_push:
        api.upload_folder(
            folder_path=str(merged_dir),
            repo_id=args.merged_repo,
            repo_type="model",
            commit_message="Publish merged Runes-1 BF16 model",
        )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
