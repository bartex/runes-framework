"""Fireworks Serverless LoRA SFT launcher for Muse Glimmer 30B (Deploy to SMI, $0 idle GPU).

Follows the official Fireworks Training cookbook (`examples.sft.muse_glimmer_starter`):
- Always run `--plan` first ($0.00) to inspect exact token count & estimated USD cost.
- Then run `--launch` to train LoRA (rank 16, Apache 2.0), promote sampler checkpoint,
  and deploy via SMI (`firectl model load-lora <id> --serverless --wait`).
- Export weights to Hugging Face `@bartdarebel/runes-1-30b` via `firectl model download`.
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

BASE_MODEL = "accounts/fireworks/models/muse-glimmer-30b"
BASE_MODEL_SHORT = "muse-glimmer-30b"
TRAIN_USD_PER_1M = 5.86


def estimate_cost(dataset_path: Path, epochs: int) -> dict[str, float | int]:
    rows = 0
    chars = 0
    with dataset_path.open("r", encoding="utf-8") as f:
        for line in f:
            if line.strip():
                rows += 1
                chars += len(line)
    est_tokens_per_epoch = max(1, chars // 4)
    total_train_tokens = est_tokens_per_epoch * epochs
    est_usd = round((total_train_tokens / 1_000_000) * TRAIN_USD_PER_1M, 2)
    return {
        "rows": rows,
        "est_tokens_per_epoch": est_tokens_per_epoch,
        "epochs": epochs,
        "est_total_train_tokens": total_train_tokens,
        "est_train_usd": est_usd,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="Plan / estimate Fireworks Serverless LoRA SFT for Muse Glimmer 30B")
    parser.add_argument("--dataset", default="dataset/out/sft_train.jsonl")
    parser.add_argument("--run-id", default="runes-glimmer-30b-sft-v1")
    parser.add_argument("--epochs", type=int, default=2)
    parser.add_argument("--lora-rank", type=int, default=16)
    parser.add_argument("--batch-size", type=int, default=16)
    args = parser.parse_args()

    dataset_path = Path(args.dataset)
    if not dataset_path.is_absolute():
        dataset_path = (Path(__file__).resolve().parents[1] / dataset_path).resolve()
    if not dataset_path.exists():
        print(f"Dataset not found: {dataset_path}. Run dataset/build_sft.py first.", file=sys.stderr)
        return 2

    est = estimate_cost(dataset_path, args.epochs)
    print("=== Fireworks Serverless LoRA SFT Plan (Muse Glimmer 30B) ===")
    print(json.dumps({"base_model": BASE_MODEL, "lora_rank": args.lora_rank, "batch_size": args.batch_size, **est}, indent=2))
    print("\nOfficial Fireworks cookbook commands (run inside cookbook/training venv):")
    print(
        f"  python -m examples.sft.muse_glimmer_starter plan --model {BASE_MODEL_SHORT} "
        f"--file {dataset_path} --run-id {args.run_id} --lora-rank {args.lora_rank} --batch-size {args.batch_size}"
    )
    print(
        f"  python -m examples.sft.muse_glimmer_starter launch --model {BASE_MODEL_SHORT} "
        f"--file {dataset_path} --run-id {args.run_id} --lora-rank {args.lora_rank} --batch-size {args.batch_size}"
    )
    print("\nDeploy to Fireworks SMI ($0/h idle):")
    print(f"  firectl model load-lora {args.run_id} --serverless --wait")
    print("\nDownload PEFT LoRA adapter for Hugging Face @bartdarebel/runes-1-30b:")
    print(f"  firectl model download {args.run_id} ./weights/runes-1-30b-lora")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
