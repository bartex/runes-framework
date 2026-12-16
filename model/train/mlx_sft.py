"""Local Apple Silicon MLX LoRA SFT launcher for System-1 Qwen3-4B (ideal for 36-48 GB M3/M4 Pro).

Prepares mlx-lm JSONL splits (train.jsonl / valid.jsonl) from our verified dataset/out/sft_*.jsonl
and prints/executes the exact `mlx_lm.lora` command with zero chain-of-thought (System-1 mode).

Usage:
  pip install mlx-lm
  python3 train/mlx_sft.py --dry-run
  python3 train/mlx_sft.py --iters 400 --batch-size 2 --lora-layers 16
"""

from __future__ import annotations

import argparse
import shutil
import subprocess
import sys
from pathlib import Path

MODEL_ROOT = Path(__file__).resolve().parents[1]
DEFAULT_BASE = "Qwen/Qwen3-4B"


def prepare_mlx_dir(src_dir: Path, mlx_dir: Path) -> tuple[int, int]:
    mlx_dir.mkdir(parents=True, exist_ok=True)
    train_src = src_dir / "sft_train.jsonl"
    val_src = src_dir / "sft_val.jsonl"
    if not train_src.exists() or not val_src.exists():
        raise FileNotFoundError(f"Missing sft_train.jsonl / sft_val.jsonl in {src_dir}. Run dataset/build_sft.py first.")
    shutil.copyfile(train_src, mlx_dir / "train.jsonl")
    shutil.copyfile(val_src, mlx_dir / "valid.jsonl")
    train_n = sum(1 for _ in train_src.open("r", encoding="utf-8"))
    val_n = sum(1 for _ in val_src.open("r", encoding="utf-8"))
    return train_n, val_n


def main() -> int:
    parser = argparse.ArgumentParser(description="Train System-1 Runes Qwen3-4B LoRA locally via Apple MLX")
    parser.add_argument("--base-model", default=DEFAULT_BASE)
    parser.add_argument("--data-dir", default=str(MODEL_ROOT / "dataset" / "out"))
    parser.add_argument("--adapter-dir", default=str(MODEL_ROOT / "weights" / "runes-1-4b-mlx-lora"))
    parser.add_argument("--iters", type=int, default=400)
    parser.add_argument("--batch-size", type=int, default=2)
    parser.add_argument("--learning-rate", type=float, default=1e-4)
    parser.add_argument("--num-layers", type=int, default=16)
    parser.add_argument("--max-seq-length", type=int, default=2048)
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()

    src_dir = Path(args.data_dir)
    mlx_dir = src_dir / "mlx"
    train_n, val_n = prepare_mlx_dir(src_dir, mlx_dir)

    cmd = [
        sys.executable,
        "-m",
        "mlx_lm",
        "lora",
        "--model",
        args.base_model,
        "--train",
        "--data",
        str(mlx_dir),
        "--adapter-path",
        args.adapter_dir,
        "--iters",
        str(args.iters),
        "--batch-size",
        str(args.batch_size),
        "--learning-rate",
        str(args.learning_rate),
        "--num-layers",
        str(args.num_layers),
        "--max-seq-length",
        str(args.max_seq_length),
        "--mask-prompt",
    ]

    print(f"Prepared MLX dataset: train={train_n}, valid={val_n} -> {mlx_dir}")
    print("Command:\n ", " ".join(cmd))
    if args.dry_run:
        return 0

    subprocess.run(cmd, check=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
