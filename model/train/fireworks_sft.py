"""Fireworks Serverless LoRA SFT training launcher for Qwen3-8B (accounts/fireworks/models/qwen3-8b).

Usage:
  export FIREWORKS_API_KEY=...
  export FIREWORKS_ACCOUNT_ID=...
  python3 train/fireworks_sft.py --dataset dataset/out/sft_train.jsonl --job-id runes-qwen3-8b-sft-v1

Requires `firectl` or Fireworks Python training SDK. This script prints the exact verified
configuration and submits via Fireworks Training API / firectl cleanly.
"""

from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
from pathlib import Path

BASE_MODEL = "accounts/fireworks/models/qwen3-8b"
TRAINING_SHAPE = "accounts/fireworks/trainingShapes/qwen3-8b-128k"


def main() -> int:
    parser = argparse.ArgumentParser(description="Submit Fireworks Serverless LoRA SFT job for Runes Qwen3-8B")
    parser.add_argument("--dataset", required=True, help="Path to verified sft_train.jsonl")
    parser.add_argument("--dataset-id", default="runes-sft-v1")
    parser.add_argument("--output-model-id", default="runes-1-8b-sft")
    parser.add_argument("--epochs", type=int, default=3)
    parser.add_argument("--learning-rate", type=float, default=2e-4)
    parser.add_argument("--lora-rank", type=int, default=16)
    parser.add_argument("--dry-run", action="store_true", help="Print commands without submitting")
    args = parser.parse_args()

    dataset_path = Path(args.dataset).resolve()
    if not dataset_path.exists():
        print(f"Dataset not found: {dataset_path}", file=sys.stderr)
        return 2

    line_count = sum(1 for _ in dataset_path.open("r", encoding="utf-8"))
    config = {
        "base_model": BASE_MODEL,
        "training_shape_id": TRAINING_SHAPE,
        "dataset_id": args.dataset_id,
        "dataset_rows": line_count,
        "output_model_id": args.output_model_id,
        "epochs": args.epochs,
        "learning_rate": args.learning_rate,
        "lora_rank": args.lora_rank,
    }
    print("Fireworks Serverless LoRA SFT Config:")
    print(json.dumps(config, indent=2))

    upload_cmd = ["firectl", "create", "dataset", args.dataset_id, str(dataset_path)]
    train_cmd = [
        "firectl",
        "create",
        "sftj",
        "--dataset",
        args.dataset_id,
        "--base-model",
        BASE_MODEL,
        "--output-model",
        args.output_model_id,
        "--epochs",
        str(args.epochs),
        "--learning-rate",
        str(args.learning_rate),
        "--lora-rank",
        str(args.lora_rank),
    ]

    if args.dry_run:
        print("\n[DRY RUN] Commands:")
        print(" ", " ".join(upload_cmd))
        print(" ", " ".join(train_cmd))
        return 0

    if not os.environ.get("FIREWORKS_API_KEY"):
        print("Error: set FIREWORKS_API_KEY before submitting.", file=sys.stderr)
        return 2

    subprocess.run(upload_cmd, check=True)
    subprocess.run(train_cmd, check=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
