#!/usr/bin/env python3
"""Convenience CLI for the Runes-1 HF Jobs pipeline (upload dataset, plan, eval-base, train-sft, eval-sft, score).

`--plan` is free and read-only. Every action that mutates Hugging Face or submits
an HF Job prints the exact command and estimated cost first and waits for the
owner to type 'yes'. No paid job is ever submitted without that confirmation.
"""

from __future__ import annotations

import argparse
import json
import math
import os
import shutil
import subprocess
import sys
from pathlib import Path
from typing import Any

SCRIPT_DIR = Path(__file__).resolve().parent
MODEL_ROOT = SCRIPT_DIR.parents[1]
RUNES_ROOT = MODEL_ROOT.parent
DATASET_OUT_DIR = MODEL_ROOT / "dataset" / "out"

BASE_MODEL = "meta-models/Muse-Glimmer-30B"
DATASET_REPO = "bartdarebel/runes-1-dataset"
OUTPUT_REPO = "bartdarebel/runes-1-30b"
LORA_REPO = "bartdarebel/runes-1-30b-lora"
TRAIN_FLAVOR = "h200"
EVAL_FLAVOR = "h200"
TRAIN_TIMEOUT = "5h"
EVAL_TIMEOUT = "90m"
SMOKE_TIMEOUT = "20m"
SMOKE_STEPS = 5
GRPO_TIMEOUT = "90m"
GRPO_TRAIN_TIMEOUT = "60m"
MERGE_TIMEOUT = "45m"
GRPO_EPOCHS = 2
GRPO_LR = 4e-6
GRPO_BETA_KL = 0.04
GRPO_CLIP_EPS = 0.2
GRPO_GROUP_SIZE = 4
GRPO_TEMPERATURE = 0.7
GRPO_TOP_P = 0.95
GRPO_MAX_NEW_TOKENS = 1024
GRPO_BATCH_SIZE = 16
GRPO_SAVE_EVERY = 250
EVAL_LABELS = {
    "eval-base": "base",
    "eval-sft": "sft",
    "eval-grpo": "grpo",
}
TRAIN_EPOCHS = 2
EFF_BATCH_SIZE = 16
MICRO_BATCH_SIZE = 2
JOB_ENV = [
    "PYTORCH_CUDA_ALLOC_CONF=expandable_segments:True",
    "HF_HOME=/tmp/hf",
]
MAX_LENGTH = 4096
LR = 6e-5
WARMUP_RATIO = 0.05
LORA_RANK = 16
LORA_ALPHA = 32
LORA_DROPOUT = 0.05
TARGET_MODULES = [
    "q_proj",
    "k_proj",
    "v_proj",
    "o_proj",
    "gate_proj",
    "up_proj",
    "down_proj",
]
MAX_NEW_TOKENS = 2048
REASONING_STRENGTH = "low"
MODEL_DOWNLOAD_GB = 59.6
TRAIN_TOKENS_PER_SEC_RANGE = (1000, 2500)
EVAL_TOKENS_PER_SEC_RANGE = (40, 70)
EVAL_AVG_COMPLETION_TOKENS = 600
SETUP_MINUTES = 10
FALLBACK_HOURLY_USD = {
    "h200": 5.00,
    "a100-large": 2.50,
    "rtx-pro-6000": 2.75,
    "l40sx4": 8.30,
}
JOB_DEPS = [
    "torch==2.15.0",
    "transformers==5.27.1",
    "peft==0.22.0",
    "accelerate>=1.12.0,<2",
    "huggingface_hub>=1.33.0",
    "safetensors>=0.6.0",
]


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Runes-1 HF Jobs launcher")
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument(
        "--plan",
        action="store_true",
        help="Free dry run: dataset stats, commands, time and cost estimate",
    )
    mode.add_argument(
        "--upload-dataset",
        action="store_true",
        help=f"Create private {DATASET_REPO} and upload dataset files",
    )
    mode.add_argument(
        "--eval-base",
        action="store_true",
        help="Submit Job 0: base Muse Glimmer 30B on runes-bench",
    )
    mode.add_argument(
        "--smoke-sft",
        action="store_true",
        help="Submit 5-step smoke SFT job on h200 (timeout 20m, ~$0.60)",
    )
    mode.add_argument(
        "--train-sft",
        action="store_true",
        help="Submit Job 1: LoRA rank 16 SFT on HF Jobs",
    )
    mode.add_argument(
        "--eval-sft",
        action="store_true",
        help="Submit Job 2: Runes-1 SFT adapter on runes-bench",
    )
    mode.add_argument(
        "--eval-grpo",
        action="store_true",
        help="Submit GRPO adapter eval on runes-bench",
    )
    mode.add_argument(
        "--rollout-grpo",
        action="store_true",
        help="Submit Step 6: GRPO rollouts (G=4) on RLVR prompts",
    )
    mode.add_argument(
        "--train-grpo",
        action="store_true",
        help="Submit Step 7: offline GRPO training + runes-bench eval in one job",
    )
    mode.add_argument(
        "--merge-bf16",
        action="store_true",
        help="Submit Step 8: merge BF16 and publish private BF16 + LoRA repos",
    )
    mode.add_argument(
        "--score",
        metavar="LABEL",
        help="Score HF eval results locally (base, sft or grpo)",
    )
    parser.add_argument(
        "--detach",
        action="store_true",
        help="Submit HF Job in background and return immediately",
    )
    parser.add_argument(
        "-y",
        "--yes",
        action="store_true",
        help="Skip the interactive confirmation prompt after printing cost and command",
    )
    parser.add_argument("--epochs", type=int, default=TRAIN_EPOCHS)
    parser.add_argument("--micro-batch", type=int, default=MICRO_BATCH_SIZE)
    parser.add_argument("--max-steps", type=int, default=0)
    parser.add_argument("--max-new-tokens", type=int, default=MAX_NEW_TOKENS)
    parser.add_argument(
        "--adapter-subdir",
        default="grpo",
        help="Adapter subdir for --merge-bf16 ('' for SFT adapter at repo root)",
    )
    parser.add_argument(
        "--compare-labels",
        default="",
        help="Comma-separated labels for the --score comparison table",
    )
    parser.add_argument(
        "--results-file", default="", help="Local raw_outputs.jsonl for --score"
    )
    args = parser.parse_args()
    if args.epochs < 1:
        parser.error("--epochs must be >= 1")
    if args.micro_batch < 1:
        parser.error("--micro-batch must be >= 1")
    if EFF_BATCH_SIZE % args.micro_batch != 0:
        parser.error(f"--micro-batch must divide {EFF_BATCH_SIZE}")
    if args.max_steps < 0:
        parser.error("--max-steps must be >= 0")
    return args


def load_hf_token() -> str:
    token = os.environ.get("HF_TOKEN") or ""
    if token:
        return token
    try:
        from huggingface_hub import get_token
    except ImportError:
        return ""
    token = get_token() or ""
    return token


def hardware_prices() -> tuple[dict[str, float], str]:
    hf_bin = shutil.which("hf")
    if hf_bin:
        completed = subprocess.run(
            [hf_bin, "jobs", "hardware", "--json"],
            capture_output=True,
            text=True,
            check=False,
            timeout=60,
        )
        if completed.returncode == 0:
            try:
                rows = json.loads(completed.stdout)
                prices = {}
                for row in rows:
                    price_text = str(row.get("cost/hour", "")).replace("$", "")
                    try:
                        prices[row["name"]] = float(price_text)
                    except ValueError:
                        continue
                if prices:
                    return prices, "live `hf jobs hardware --json`"
            except (json.JSONDecodeError, KeyError, TypeError, ValueError):
                pass
    return dict(FALLBACK_HOURLY_USD), "fallback snapshot"


def count_lines(path: Path) -> int:
    if not path.is_file():
        return 0
    with path.open("r", encoding="utf-8") as handle:
        return sum(1 for line in handle if line.strip())


def compute_token_stats(out_dir: Path) -> dict[str, Any] | None:
    try:
        sys.path.insert(0, str(MODEL_ROOT))
        from training.renderer import TrainOnWhat, get_renderer
        from training.renderer.tokenizer import get_tokenizer
    except (ImportError, OSError):
        return None

    try:
        tokenizer = get_tokenizer("meta-models/Muse-Glimmer-30B")
        renderer = get_renderer("muse_glimmer", tokenizer)
    except (ImportError, OSError, ValueError):
        return None

    stats: dict[str, Any] = {}
    for split, filename in (("train", "sft_train.jsonl"), ("val", "sft_val.jsonl")):
        path = out_dir / filename
        if not path.is_file():
            continue
        total_tokens = 0
        trained_tokens = 0
        max_tokens = 0
        rows = 0
        with path.open("r", encoding="utf-8") as handle:
            for line in handle:
                if not line.strip():
                    continue
                row = json.loads(line)
                model_input, weights = renderer.build_supervised_example(
                    row["messages"],
                    train_on_what=TrainOnWhat.LAST_ASSISTANT_TURN,
                )
                tokens = model_input.to_ints()
                weight_list = weights.tolist()
                rows += 1
                total_tokens += len(tokens)
                trained_tokens += sum(1 for weight in weight_list if weight > 0)
                max_tokens = max(max_tokens, len(tokens))
        stats[split] = {
            "rows": rows,
            "total_tokens": total_tokens,
            "trained_tokens": trained_tokens,
            "max_tokens": max_tokens,
            "mean_tokens": round(total_tokens / rows, 1) if rows else 0.0,
        }
    return stats


def build_plan(args: argparse.Namespace) -> dict[str, Any]:
    prices, price_source = hardware_prices()
    token_stats = compute_token_stats(DATASET_OUT_DIR)
    train_rows = count_lines(DATASET_OUT_DIR / "sft_train.jsonl")
    val_rows = count_lines(DATASET_OUT_DIR / "sft_val.jsonl")
    rlvr_rows = count_lines(DATASET_OUT_DIR / "rlvr_prompts.jsonl")
    bench_rows = count_lines(DATASET_OUT_DIR / "eval_bench_prompts.jsonl")

    if token_stats and "train" in token_stats:
        tokens_per_epoch = token_stats["train"]["total_tokens"]
        trained_tokens_per_epoch = token_stats["train"]["trained_tokens"]
        max_tokens = token_stats["train"]["max_tokens"]
        token_source = "exact Muse Glimmer renderer + tokenizer"
    else:
        tokens_per_epoch = int((DATASET_OUT_DIR / "sft_train.jsonl").stat().st_size / 4)
        trained_tokens_per_epoch = tokens_per_epoch
        max_tokens = MAX_LENGTH
        token_source = "chars/4 fallback (tokenizer unavailable)"

    steps_per_epoch = math.ceil(train_rows / EFF_BATCH_SIZE)
    total_steps = steps_per_epoch * args.epochs
    total_train_tokens = tokens_per_epoch * args.epochs

    train_price = prices.get(TRAIN_FLAVOR, FALLBACK_HOURLY_USD[TRAIN_FLAVOR])
    eval_price = prices.get(EVAL_FLAVOR, FALLBACK_HOURLY_USD[EVAL_FLAVOR])

    train_hours_low = SETUP_MINUTES / 60 + total_train_tokens / (
        TRAIN_TOKENS_PER_SEC_RANGE[1] * 3600
    )
    train_hours_high = SETUP_MINUTES / 60 + total_train_tokens / (
        TRAIN_TOKENS_PER_SEC_RANGE[0] * 3600
    )
    train_timeout_hours = 5.0
    eval_tokens_total = bench_rows * EVAL_AVG_COMPLETION_TOKENS
    eval_hours_low = SETUP_MINUTES / 60 + eval_tokens_total / (
        EVAL_TOKENS_PER_SEC_RANGE[1] * 3600
    )
    eval_hours_high = SETUP_MINUTES / 60 + eval_tokens_total / (
        EVAL_TOKENS_PER_SEC_RANGE[0] * 3600
    )
    eval_timeout_hours = 1.5

    def job_block(
        name: str,
        flavor: str,
        price: float,
        low_h: float,
        high_h: float,
        ceiling_h: float,
    ) -> dict[str, Any]:
        return {
            "name": name,
            "flavor": flavor,
            "usd_per_hour": price,
            "estimated_hours_range": [round(low_h, 2), round(high_h, 2)],
            "estimated_cost_usd_range": [
                round(low_h * price, 2),
                round(high_h * price, 2),
            ],
            "timeout_hours": ceiling_h,
            "max_cost_usd_at_timeout": round(ceiling_h * price, 2),
        }

    job0 = job_block(
        "runes-eval-base",
        EVAL_FLAVOR,
        eval_price,
        eval_hours_low,
        eval_hours_high,
        eval_timeout_hours,
    )
    job1 = job_block(
        "runes-sft-v1",
        TRAIN_FLAVOR,
        train_price,
        train_hours_low,
        train_hours_high,
        train_timeout_hours,
    )
    job2 = job_block(
        "runes-eval-sft",
        EVAL_FLAVOR,
        eval_price,
        eval_hours_low,
        eval_hours_high,
        eval_timeout_hours,
    )
    job_smoke = job_block(
        "runes-sft-smoke",
        TRAIN_FLAVOR,
        train_price,
        0.08,
        0.16,
        20.0 / 60.0,
    )
    job_rollout_grpo = job_block(
        "runes-grpo-rollout",
        TRAIN_FLAVOR,
        train_price,
        0.40,
        0.60,
        90.0 / 60.0,
    )
    job_train_grpo = job_block(
        "runes-grpo-train",
        TRAIN_FLAVOR,
        train_price,
        0.45,
        0.85,
        1.0,
    )
    job_merge_bf16 = job_block(
        "runes-merge-bf16",
        TRAIN_FLAVOR,
        train_price,
        0.30,
        0.50,
        45.0 / 60.0,
    )
    all_jobs = (
        job0,
        job1,
        job2,
        job_rollout_grpo,
        job_train_grpo,
        job_merge_bf16,
    )
    low_total = round(
        sum(job["estimated_cost_usd_range"][0] for job in all_jobs),
        2,
    )
    high_total = round(
        sum(job["estimated_cost_usd_range"][1] for job in all_jobs),
        2,
    )
    ceiling_total = round(
        sum(job["max_cost_usd_at_timeout"] for job in all_jobs),
        2,
    )

    return {
        "mode": "plan (free, no HF Job submitted, no repo mutated)",
        "hf_auth_user": os.environ.get("HF_USER_HINT", "bartdarebel"),
        "base_model": BASE_MODEL,
        "dataset_repo": DATASET_REPO,
        "output_repo": OUTPUT_REPO,
        "dataset": {
            "sft_train_rows": train_rows,
            "sft_val_rows": val_rows,
            "rlvr_prompt_rows": rlvr_rows,
            "bench_eval_prompt_rows": bench_rows,
            "split": "92% train / 8% val",
            "token_source": token_source,
            "tokens_per_epoch": tokens_per_epoch,
            "trained_tokens_per_epoch": trained_tokens_per_epoch,
            "max_tokens": max_tokens,
            "token_stats": token_stats,
        },
        "training": {
            "lora_rank": LORA_RANK,
            "lora_alpha": LORA_ALPHA,
            "lora_dropout": LORA_DROPOUT,
            "target_modules": TARGET_MODULES,
            "epochs": args.epochs,
            "eff_batch_size": EFF_BATCH_SIZE,
            "micro_batch_size": args.micro_batch,
            "grad_accum": EFF_BATCH_SIZE // args.micro_batch,
            "max_steps": args.max_steps,
            "dataloader_num_workers": 0,
            "learning_rate": LR,
            "warmup_ratio": WARMUP_RATIO,
            "max_length": MAX_LENGTH,
            "steps_per_epoch": steps_per_epoch,
            "total_steps": total_steps,
            "total_train_tokens": total_train_tokens,
        },
        "pricing": {
            "source": price_source,
            "flavors": {
                key: prices.get(key)
                for key in (TRAIN_FLAVOR, EVAL_FLAVOR, "a100-large", "l40sx4")
            },
        },
        "jobs": {
            "job_smoke_sft": job_smoke,
            "job_0_eval_base": job0,
            "job_1_train_sft": job1,
            "job_2_eval_sft": job2,
            "job_3_rollout_grpo": job_rollout_grpo,
            "job_4_train_grpo": job_train_grpo,
            "job_5_merge_bf16": job_merge_bf16,
        },
        "total": {
            "estimated_usd_range": [low_total, high_total],
            "max_usd_at_timeout": ceiling_total,
            "budget_usd": 93.0,
            "fits_budget": ceiling_total <= 93.0,
        },
        "assumptions": {
            "model_download_gb": MODEL_DOWNLOAD_GB,
            "setup_minutes_per_job": SETUP_MINUTES,
            "train_tokens_per_sec_range": list(TRAIN_TOKENS_PER_SEC_RANGE),
            "eval_tokens_per_sec_range": list(EVAL_TOKENS_PER_SEC_RANGE),
            "eval_avg_completion_tokens": EVAL_AVG_COMPLETION_TOKENS,
            "eval_reasoning_strength": REASONING_STRENGTH,
            "eval_max_new_tokens": args.max_new_tokens,
        },
    }


def print_plan(plan: dict[str, Any]) -> None:
    print(json.dumps(plan, indent=2))
    print("\n=== HF Jobs cost summary ===")
    for key, job in plan["jobs"].items():
        low, high = job["estimated_cost_usd_range"]
        print(
            f"  {key}: {job['flavor']} @ ${job['usd_per_hour']:.2f}/h -> "
            f"{job['estimated_hours_range'][0]:.2f}-{job['estimated_hours_range'][1]:.2f} h -> "
            f"${low:.2f}-${high:.2f} (timeout {job['timeout_hours']}h ceiling ${job['max_cost_usd_at_timeout']:.2f})"
        )
    low, high = plan["total"]["estimated_usd_range"]
    print(
        f"  TOTAL: ${low:.2f}-${high:.2f} (timeout ceiling ${plan['total']['max_usd_at_timeout']:.2f}); "
        f"budget ${plan['total']['budget_usd']:.2f}; fits: {plan['total']['fits_budget']}"
    )


def ensure_non_empty_command(command: list[str]) -> list[str]:
    empty_positions = [index for index, arg in enumerate(command) if len(arg) < 1]
    if empty_positions:
        raise ValueError(
            f"Command contains empty arguments at positions {empty_positions}"
        )
    return command


def extend_optional(command: list[str], flag: str, value: str) -> None:
    if not value:
        return
    command.extend([flag, value])


def job_command(action: str, args: argparse.Namespace) -> list[str]:
    hf_bin = shutil.which("hf")
    if not hf_bin:
        raise SystemExit("`hf` CLI not found on PATH")
    base = [
        hf_bin,
        "jobs",
        "uv",
        "run",
        "--secrets",
        "HF_TOKEN",
    ]
    for dep in JOB_DEPS:
        base.extend(["--with", dep])
    for env_pair in JOB_ENV:
        base.extend(["-e", env_pair])
    if args.detach:
        base.append("--detach")

    if action in EVAL_LABELS:
        label = EVAL_LABELS[action]
        is_base = action == "eval-base"
        command_args = [
            "--flavor",
            EVAL_FLAVOR,
            "--timeout",
            EVAL_TIMEOUT,
            "--name",
            f"runes-{action}",
            str(SCRIPT_DIR / "eval_bench_hf.py"),
            "--base-model",
            BASE_MODEL,
            "--adapter",
            "none" if is_base else OUTPUT_REPO,
            "--label",
            label,
            "--prompts-repo",
            DATASET_REPO,
            "--prompts-file",
            "eval_bench_prompts.jsonl",
            "--output-repo",
            OUTPUT_REPO,
            "--max-new-tokens",
            str(args.max_new_tokens),
            "--reasoning-strength",
            REASONING_STRENGTH,
        ]
        if action == "eval-grpo":
            command_args.extend(["--adapter-subdir", "grpo"])
        base.extend(command_args)
        return ensure_non_empty_command(base)

    if action in ("train-sft", "smoke-sft"):
        is_smoke = action == "smoke-sft"
        timeout = SMOKE_TIMEOUT if is_smoke else TRAIN_TIMEOUT
        name = "runes-sft-smoke" if is_smoke else "runes-sft-v1"
        epochs = 1 if is_smoke else args.epochs
        max_steps = SMOKE_STEPS if is_smoke else args.max_steps
        base.extend(
            [
                "--flavor",
                TRAIN_FLAVOR,
                "--timeout",
                timeout,
                "--name",
                name,
                str(SCRIPT_DIR / "train_sft_hf.py"),
                "--base-model",
                BASE_MODEL,
                "--dataset-repo",
                DATASET_REPO,
                "--dataset-file",
                "sft_train.jsonl",
                "--val-file",
                "sft_val.jsonl",
                "--output-repo",
                OUTPUT_REPO,
                "--lora-rank",
                str(LORA_RANK),
                "--lora-alpha",
                str(LORA_ALPHA),
                "--lora-dropout",
                str(LORA_DROPOUT),
                "--target-modules",
                ",".join(TARGET_MODULES),
                "--learning-rate",
                str(LR),
                "--epochs",
                str(epochs),
                "--eff-batch-size",
                str(EFF_BATCH_SIZE),
                "--micro-batch",
                str(args.micro_batch),
                "--max-length",
                str(MAX_LENGTH),
                "--warmup-ratio",
                str(WARMUP_RATIO),
            ]
        )
        if max_steps > 0:
            base.extend(["--max-steps", str(max_steps)])
        if is_smoke:
            base.extend(
                [
                    "--val-samples",
                    "2",
                    "--output-subdir",
                    "smoke",
                ]
            )
        return ensure_non_empty_command(base)

    if action == "rollout-grpo":
        base.extend(
            [
                "--flavor",
                TRAIN_FLAVOR,
                "--timeout",
                GRPO_TIMEOUT,
                "--name",
                "runes-grpo-rollout",
                str(SCRIPT_DIR / "rollout_grpo_hf.py"),
                "--base-model",
                BASE_MODEL,
                "--adapter-repo",
                OUTPUT_REPO,
                "--dataset-repo",
                DATASET_REPO,
                "--prompts-file",
                "rlvr_prompts.jsonl",
                "--output-repo",
                DATASET_REPO,
                "--output-repo-type",
                "dataset",
                "--output-subdir",
                "grpo",
                "--group-size",
                str(GRPO_GROUP_SIZE),
                "--temperature",
                str(GRPO_TEMPERATURE),
                "--top-p",
                str(GRPO_TOP_P),
                "--max-new-tokens",
                str(GRPO_MAX_NEW_TOKENS),
                "--batch-size",
                str(GRPO_BATCH_SIZE),
                "--save-every",
                str(GRPO_SAVE_EVERY),
                "--reasoning-strength",
                REASONING_STRENGTH,
            ]
        )
        return ensure_non_empty_command(base)

    if action == "train-grpo":
        base.extend(
            [
                "--flavor",
                TRAIN_FLAVOR,
                "--timeout",
                GRPO_TRAIN_TIMEOUT,
                "--name",
                "runes-grpo-train",
                str(SCRIPT_DIR / "train_grpo_hf.py"),
                "--base-model",
                BASE_MODEL,
                "--adapter-repo",
                OUTPUT_REPO,
                "--dataset-repo",
                DATASET_REPO,
                "--dataset-file",
                "grpo_scored.jsonl",
                "--output-repo",
                OUTPUT_REPO,
                "--output-subdir",
                "grpo",
                "--learning-rate",
                str(GRPO_LR),
                "--epochs",
                str(GRPO_EPOCHS),
                "--eff-batch-size",
                str(EFF_BATCH_SIZE),
                "--micro-batch",
                str(args.micro_batch),
                "--max-length",
                str(MAX_LENGTH),
                "--warmup-ratio",
                str(WARMUP_RATIO),
                "--grad-clip",
                "1.0",
                "--beta-kl",
                str(GRPO_BETA_KL),
                "--clip-eps",
                str(GRPO_CLIP_EPS),
                "--reasoning-strength",
                REASONING_STRENGTH,
                "--eval-label",
                EVAL_LABELS["eval-grpo"],
                "--eval-prompts-file",
                "eval_bench_prompts.jsonl",
                "--eval-max-new-tokens",
                str(args.max_new_tokens),
            ]
        )
        if args.max_steps > 0:
            base.extend(["--max-steps", str(args.max_steps)])
        return ensure_non_empty_command(base)

    if action == "merge-bf16":
        base.extend(
            [
                "--flavor",
                TRAIN_FLAVOR,
                "--timeout",
                MERGE_TIMEOUT,
                "--name",
                "runes-merge-bf16",
                str(SCRIPT_DIR / "merge_publish_hf.py"),
                "--base-model",
                BASE_MODEL,
                "--adapter-repo",
                OUTPUT_REPO,
                "--merged-repo",
                OUTPUT_REPO,
                "--lora-repo",
                LORA_REPO,
                "--work-dir",
                "/tmp/merged",
                "--max-shard-size",
                "5GB",
            ]
        )
        extend_optional(base, "--adapter-subdir", args.adapter_subdir)
        return ensure_non_empty_command(base)

    raise ValueError(f"Unknown action: {action}")


def confirm_or_abort(prompt: str) -> None:
    answer = input(f"{prompt}\nType 'yes' to continue: ")
    if answer.strip().lower() != "yes":
        print("Aborted; nothing was submitted or uploaded.")
        raise SystemExit(0)


def upload_dataset(args: argparse.Namespace) -> int:
    token = load_hf_token()
    if not token:
        raise SystemExit("No HF token found (run `hf auth login` or set HF_TOKEN)")
    required = [
        "sft_train.jsonl",
        "sft_val.jsonl",
        "rlvr_prompts.jsonl",
        "eval_bench_prompts.jsonl",
    ]
    missing = [name for name in required if not (DATASET_OUT_DIR / name).is_file()]
    if missing:
        raise SystemExit(
            f"Missing dataset files in {DATASET_OUT_DIR}: {missing}. Run model/dataset/build_sft.py first."
        )
    print(
        f"Upload plan: create private dataset repo {DATASET_REPO} if missing and upload {required} from {DATASET_OUT_DIR}"
    )
    if not args.yes:
        confirm_or_abort("This uploads the dataset to Hugging Face (free, no GPU job).")
    from huggingface_hub import HfApi

    api = HfApi(token=token)
    api.create_repo(
        repo_id=DATASET_REPO, repo_type="dataset", private=True, exist_ok=True
    )
    info = api.repo_info(repo_id=DATASET_REPO, repo_type="dataset")
    if not getattr(info, "private", False):
        raise SystemExit(
            f"{DATASET_REPO} exists and is public; refusing to upload private training data there"
        )
    api.upload_folder(
        folder_path=str(DATASET_OUT_DIR),
        repo_id=DATASET_REPO,
        repo_type="dataset",
        allow_patterns=required,
        commit_message="Upload Runes-1 SFT, RLVR and runes-bench prompt datasets",
    )
    print(f"Uploaded {len(required)} files to private dataset repo {DATASET_REPO}")
    return 0


def submit_job(action: str, args: argparse.Namespace, plan: dict[str, Any]) -> int:
    token = load_hf_token()
    if not token:
        raise SystemExit("No HF token found (run `hf auth login` or set HF_TOKEN)")
    command = job_command(action, args)
    job_key = {
        "eval-base": "job_0_eval_base",
        "smoke-sft": "job_smoke_sft",
        "train-sft": "job_1_train_sft",
        "eval-sft": "job_2_eval_sft",
        "eval-grpo": "job_2_eval_sft",
        "rollout-grpo": "job_3_rollout_grpo",
        "train-grpo": "job_4_train_grpo",
        "merge-bf16": "job_5_merge_bf16",
    }[action]
    job = plan["jobs"][job_key]
    low, high = job["estimated_cost_usd_range"]
    print("\n=== Paid HF Job confirmation ===")
    print(f"Action: {action}")
    print(
        f"Flavor: {job['flavor']} @ ${job['usd_per_hour']:.2f}/h, timeout {job['timeout_hours']}h"
    )
    print(
        f"Estimated duration: {job['estimated_hours_range'][0]:.2f}-{job['estimated_hours_range'][1]:.2f} h"
    )
    print(
        f"Estimated cost: ${low:.2f}-${high:.2f} (ceiling at timeout ${job['max_cost_usd_at_timeout']:.2f})"
    )
    print("Command:")
    print("  " + " ".join(command))
    if not args.yes:
        confirm_or_abort("This submits a billable GPU Job on Hugging Face Jobs.")
    env = os.environ.copy()
    env["HF_TOKEN"] = token
    completed = subprocess.run(command, env=env, check=False)
    return completed.returncode


def score_results(args: argparse.Namespace) -> int:
    command = [
        sys.executable,
        str(SCRIPT_DIR / "score_bench_hf.py"),
        "--label",
        args.score,
    ]
    if args.results_file:
        command.extend(["--results-file", args.results_file])
    if args.compare_labels:
        command.extend(["--compare-labels", args.compare_labels])
    completed = subprocess.run(command, check=False)
    return completed.returncode


def main() -> int:
    args = parse_args()
    if args.score:
        return score_results(args)
    if args.upload_dataset:
        return upload_dataset(args)
    plan = build_plan(args)
    print_plan(plan)
    if args.plan:
        return 0
    if args.eval_base:
        return submit_job("eval-base", args, plan)
    if args.smoke_sft:
        return submit_job("smoke-sft", args, plan)
    if args.train_sft:
        return submit_job("train-sft", args, plan)
    if args.eval_sft:
        return submit_job("eval-sft", args, plan)
    if args.eval_grpo:
        return submit_job("eval-grpo", args, plan)
    if args.rollout_grpo:
        return submit_job("rollout-grpo", args, plan)
    if args.train_grpo:
        return submit_job("train-grpo", args, plan)
    if args.merge_bf16:
        return submit_job("merge-bf16", args, plan)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
