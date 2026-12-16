"""Fireworks Serverless LoRA SFT planner and launcher for Runes-1 (Muse Glimmer 30B, rank 16).

`--plan` is free: it validates the dataset, renders every row with the Muse Glimmer
tokenizer and renderer for exact token counts, runs read-only Fireworks preflight
calls, and prints the estimated USD cost. `--run` prints the same plan and exact
cost, asks for explicit confirmation, and only then starts a paid Serverless
Training run (LoRA rank 16), saves a sampler checkpoint, promotes the adapter,
and releases the training session slot.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import random
import re
import sys
from pathlib import Path
from typing import Any

MODEL_ROOT = Path(__file__).resolve().parents[1]
REPO_ROOT = MODEL_ROOT.parent
if str(MODEL_ROOT) not in sys.path:
    sys.path.insert(0, str(MODEL_ROOT))

BASE_MODEL = "accounts/fireworks/models/muse-glimmer-30b"
BASE_MODEL_ID = "muse-glimmer-30b"
TOKENIZER_MODEL = "meta-models/Muse-Glimmer-30B"
RENDERER_NAME = "muse_glimmer"
FIREWORKS_BASE_URL = "https://api.fireworks.ai"
SERVERLESS_BASE_URL = "https://api.fireworks.ai/training/v1/serverless"

DEFAULT_DATASET_DIR = MODEL_ROOT / "dataset" / "out"
DEFAULT_RUN_ID = "runes-1-30b-sft-v1"
DEFAULT_OUTPUT_MODEL_ID = "runes-1-30b-sft-v1"
DEFAULT_LORA_RANK = 16
DEFAULT_LORA_ALPHA = 32
DEFAULT_EPOCHS = 2
DEFAULT_BATCH_SIZE = 16
DEFAULT_LEARNING_RATE = 1e-4
DEFAULT_MAX_SEQ_LEN = 4096
DEFAULT_SEED = 0
DEFAULT_EVAL_AVG_COMPLETION_TOKENS = 300
DEFAULT_EVAL_MAX_TOKENS = 512

TRAIN_USD_PER_1M = 5.86
PREFILL_USD_PER_1M = 1.96
CACHED_PREFILL_USD_PER_1M = 0.39
SAMPLE_USD_PER_1M = 4.88
PRICING_SOURCE = "https://fireworks.ai/pricing"
PRICING_FETCHED_AT_UTC = "2026-12-16"
PLANNING_RANGE_LOW = 0.7
PLANNING_RANGE_HIGH = 1.3
SMI_MAX_LORA_RANK = 64

RLVR_PROMPT_COUNTS = (32, 48, 64)
RLVR_COMPLETIONS_PER_PROMPT = 4
RLVR_AVG_COMPLETION_TOKENS = 300
RLVR_MAX_COMPLETION_TOKENS = 512

ALLOWED_ROLES = {"system", "user", "assistant", "tool"}
MODEL_ID_RE = re.compile(r"^[a-z0-9][a-z0-9-]{0,62}$")


def load_api_key() -> tuple[str, str]:
    env_key = os.environ.get("FIREWORKS_API_KEY", "").strip()
    if env_key:
        return env_key, "environment"

    env_files = (
        REPO_ROOT / "framework" / ".env",
        REPO_ROOT / ".env",
    )
    for env_file in env_files:
        if not env_file.is_file():
            continue
        key = _read_key_from_env_file(env_file)
        if key:
            return key, str(env_file)
    return "", "missing"


def _read_key_from_env_file(env_file: Path) -> str:
    pattern = re.compile(r"^(?:export\s+)?FIREWORKS_API_KEY\s*=\s*(.*)$")
    found = ""
    for line in env_file.read_text(encoding="utf-8").splitlines():
        match = pattern.match(line.strip())
        if not match:
            continue
        value = match.group(1).split("#", 1)[0]
        value = value.strip().strip('"').strip("'").strip()
        if value:
            found = value
    return found


def validate_messages(messages: Any, line_no: int) -> list[str]:
    problems: list[str] = []
    if not isinstance(messages, list) or not messages:
        return [f"line {line_no}: no messages[]"]

    seen_non_system = False
    previous_role: str | None = None
    for index, message in enumerate(messages):
        if not isinstance(message, dict):
            problems.append(f"line {line_no}: message {index} is not an object")
            continue
        role = message.get("role")
        if role not in ALLOWED_ROLES:
            problems.append(f"line {line_no}: invalid role {role!r}")
            continue
        content = message.get("content")
        if not isinstance(content, (str, list)) or not content:
            problems.append(f"line {line_no}: empty content at message {index}")
        if role == "system":
            if seen_non_system:
                problems.append(
                    f"line {line_no}: system message after conversation started"
                )
        else:
            seen_non_system = True
            if role == "user" and previous_role not in {None, "assistant"}:
                problems.append(f"line {line_no}: user cannot follow {previous_role!r}")
            if role == "assistant" and previous_role not in {"user", "tool"}:
                problems.append(
                    f"line {line_no}: assistant cannot follow {previous_role!r}"
                )
            if role == "tool" and previous_role not in {"assistant", "tool"}:
                problems.append(f"line {line_no}: tool cannot follow {previous_role!r}")
            previous_role = role

    non_system_roles = [
        m["role"] for m in messages if isinstance(m, dict) and m.get("role") != "system"
    ]
    if not non_system_roles:
        problems.append(f"line {line_no}: no user message")
    elif non_system_roles[0] != "user":
        problems.append(f"line {line_no}: first non-system role must be user")
    if (
        messages
        and isinstance(messages[-1], dict)
        and messages[-1].get("role") != "assistant"
    ):
        problems.append(f"line {line_no}: final role must be assistant")
    return problems


def load_dataset(path: Path) -> dict[str, Any]:
    if not path.is_file():
        raise FileNotFoundError(f"Dataset not found: {path}")

    raw_bytes = path.read_bytes()
    rows: list[dict[str, Any]] = []
    problems: list[str] = []
    lines = raw_bytes.decode("utf-8").splitlines()
    for line_no, line in enumerate(lines, start=1):
        if not line.strip():
            continue
        try:
            row = json.loads(line)
        except json.JSONDecodeError as exc:
            problems.append(f"line {line_no}: invalid JSONL: {exc}")
            continue
        if not isinstance(row, dict):
            problems.append(f"line {line_no}: row is not a JSON object")
            continue
        row_problems = validate_messages(row.get("messages"), line_no)
        problems.extend(row_problems)
        rows.append(row)

    return {
        "path": str(path),
        "rows": rows,
        "row_count": len(rows),
        "problems": problems,
        "sha256": hashlib.sha256(raw_bytes).hexdigest(),
    }


def load_renderer() -> tuple[Any, Any]:
    try:
        from training.renderer import get_renderer
        from training.renderer.tokenizer import get_tokenizer
    except ImportError as exc:
        raise RuntimeError(
            "Fireworks cookbook renderer is not installed. Run this script with model/.venv/bin/python "
            "after installing fireworks-training-cookbook."
        ) from exc

    tokenizer = get_tokenizer(TOKENIZER_MODEL)
    renderer = get_renderer(RENDERER_NAME, tokenizer)
    return tokenizer, renderer


def render_split(
    renderer: Any, rows: list[dict[str, Any]], max_seq_len: int
) -> dict[str, Any]:
    from training.renderer import TrainOnWhat

    token_counts: list[int] = []
    trained_counts: list[int] = []
    oversized: list[int] = []
    empty_loss: list[int] = []
    rendered: list[tuple[list[int], list[float]]] = []

    for index, row in enumerate(rows):
        model_input, weights = renderer.build_supervised_example(
            row["messages"],
            train_on_what=TrainOnWhat.LAST_ASSISTANT_TURN,
        )
        tokens = [int(token) for token in model_input.to_ints()]
        weight_list = [float(weight) for weight in weights.tolist()]
        if len(tokens) > max_seq_len:
            oversized.append(index)
            continue
        if len(tokens) < 2 or not any(weight > 0 for weight in weight_list[1:]):
            empty_loss.append(index)
            continue
        token_counts.append(len(tokens))
        trained_counts.append(sum(1 for weight in weight_list if weight > 0))
        rendered.append((tokens, weight_list))

    total_tokens = sum(token_counts)
    trained_tokens = sum(trained_counts)
    row_count = len(token_counts)
    return {
        "input_rows": len(rows),
        "rendered_rows": row_count,
        "oversized_rows": oversized,
        "empty_loss_rows": empty_loss,
        "total_tokens": total_tokens,
        "trained_tokens": trained_tokens,
        "prompt_tokens": total_tokens - trained_tokens,
        "min_tokens": min(token_counts) if token_counts else 0,
        "max_tokens": max(token_counts) if token_counts else 0,
        "mean_tokens": round(total_tokens / row_count, 1) if row_count else 0.0,
        "mean_prompt_tokens": round((total_tokens - trained_tokens) / row_count, 1)
        if row_count
        else 0.0,
        "rendered": rendered,
    }


def usd(tokens: int, rate_per_1m: float) -> float:
    return tokens / 1_000_000 * rate_per_1m


def planning_range(point_usd: float) -> dict[str, float]:
    low = round(point_usd * PLANNING_RANGE_LOW, 2)
    high = round(point_usd * PLANNING_RANGE_HIGH, 2)
    return {"low_usd": low, "high_usd": high}


def estimate_sft_costs(
    train_stats: dict[str, Any], val_stats: dict[str, Any]
) -> dict[str, Any]:
    epoch_costs: dict[str, Any] = {}
    for epochs in (1, 2):
        trainer_tokens = train_stats["total_tokens"] * epochs
        point = usd(trainer_tokens, TRAIN_USD_PER_1M)
        loss_only_tokens = train_stats["trained_tokens"] * epochs
        loss_only = usd(loss_only_tokens, TRAIN_USD_PER_1M)
        epoch_costs[str(epochs)] = {
            "epochs": epochs,
            "trainer_tokens": trainer_tokens,
            "point_usd": round(point, 2),
            "planning_range": planning_range(point),
            "loss_weighted_tokens_only": {
                "tokens": loss_only_tokens,
                "point_usd": round(loss_only, 2),
            },
        }

    val_rows = val_stats["rendered_rows"]
    val_prompt_tokens = val_stats["prompt_tokens"]
    val_completion_est = val_rows * DEFAULT_EVAL_AVG_COMPLETION_TOKENS
    val_completion_max = val_rows * DEFAULT_EVAL_MAX_TOKENS
    per_pass_est = usd(val_prompt_tokens, PREFILL_USD_PER_1M) + usd(
        val_completion_est, SAMPLE_USD_PER_1M
    )
    per_pass_max = usd(val_prompt_tokens, PREFILL_USD_PER_1M) + usd(
        val_completion_max, SAMPLE_USD_PER_1M
    )

    two_epoch_point = epoch_costs["2"]["point_usd"]
    two_epoch_range = epoch_costs["2"]["planning_range"]
    eval_two_pass_est = per_pass_est * 2
    eval_two_pass_max = per_pass_max * 2

    return {
        "pricing_source": PRICING_SOURCE,
        "pricing_fetched_at_utc": PRICING_FETCHED_AT_UTC,
        "rates_usd_per_1m_tokens": {
            "train": TRAIN_USD_PER_1M,
            "prefill": PREFILL_USD_PER_1M,
            "cached_prefill": CACHED_PREFILL_USD_PER_1M,
            "sample": SAMPLE_USD_PER_1M,
        },
        "sft_train": epoch_costs,
        "validation_sampling": {
            "rows": val_rows,
            "prompt_tokens_per_pass": val_prompt_tokens,
            "assumed_completion_tokens_per_row": DEFAULT_EVAL_AVG_COMPLETION_TOKENS,
            "max_completion_tokens_per_row": DEFAULT_EVAL_MAX_TOKENS,
            "estimated_usd_per_pass": round(per_pass_est, 2),
            "max_usd_per_pass": round(per_pass_max, 2),
            "base_plus_tuned_estimated_usd": round(eval_two_pass_est, 2),
            "base_plus_tuned_max_usd": round(eval_two_pass_max, 2),
            "note": "Billed separately at prefill/sample rates; repeated system prefix may bill at cached prefill.",
        },
        "total_two_epochs_plus_eval": {
            "point_usd": round(two_epoch_point + eval_two_pass_est, 2),
            "range_usd": {
                "low": round(two_epoch_range["low_usd"] + eval_two_pass_est, 2),
                "high": round(two_epoch_range["high_usd"] + eval_two_pass_max, 2),
            },
        },
    }


def estimate_rlvr(train_stats: dict[str, Any]) -> dict[str, Any]:
    avg_prompt = round(train_stats["mean_prompt_tokens"])
    configs: list[dict[str, Any]] = []
    for prompts in RLVR_PROMPT_COUNTS:
        rollouts = prompts * RLVR_COMPLETIONS_PER_PROMPT
        prefill_tokens = rollouts * avg_prompt
        sample_tokens = rollouts * RLVR_AVG_COMPLETION_TOKENS
        sample_tokens_max = rollouts * RLVR_MAX_COMPLETION_TOKENS
        train_tokens = rollouts * (avg_prompt + RLVR_AVG_COMPLETION_TOKENS)
        train_tokens_max = rollouts * (avg_prompt + RLVR_MAX_COMPLETION_TOKENS)
        point = (
            usd(prefill_tokens, PREFILL_USD_PER_1M)
            + usd(sample_tokens, SAMPLE_USD_PER_1M)
            + usd(train_tokens, TRAIN_USD_PER_1M)
        )
        max_point = (
            usd(prefill_tokens, PREFILL_USD_PER_1M)
            + usd(sample_tokens_max, SAMPLE_USD_PER_1M)
            + usd(train_tokens_max, TRAIN_USD_PER_1M)
        )
        configs.append(
            {
                "prompts": prompts,
                "completions_per_prompt": RLVR_COMPLETIONS_PER_PROMPT,
                "rollouts": rollouts,
                "estimated_usd": round(point, 2),
                "planning_range": planning_range(point),
                "max_completion_estimate_usd": round(max_point, 2),
            }
        )

    return {
        "assumptions": {
            "avg_prompt_tokens": avg_prompt,
            "avg_completion_tokens": RLVR_AVG_COMPLETION_TOKENS,
            "max_completion_tokens": RLVR_MAX_COMPLETION_TOKENS,
            "prefill_billed_uncached": True,
            "train_tokens_include_prompt_and_completion": True,
        },
        "configs": configs,
        "reward": "score_runes_diff() from model/bench/verify_bridge.py (deterministic, local via tsx verify-cli.ts)",
    }


def preflight_fireworks(api_key: str) -> dict[str, Any]:
    if not api_key:
        return {
            "status": "skipped",
            "reason": "FIREWORKS_API_KEY not found in environment or framework/.env",
        }

    try:
        from fireworks import Fireworks, FireworksError
    except ImportError:
        return {
            "status": "skipped",
            "reason": "fireworks-ai is not installed in this interpreter",
        }

    result: dict[str, Any] = {
        "status": "ok",
        "mutations": "none (read-only calls only)",
    }
    try:
        client = Fireworks(api_key=api_key, timeout=60)
        accounts = list(client.accounts.list(page_size=10))
        result["accounts"] = [account.name for account in accounts]
    except (FireworksError, OSError, ValueError) as exc:
        result["status"] = "error"
        result["accounts_error"] = f"{type(exc).__name__}: {exc}"
        return result

    if not accounts:
        result["status"] = "error"
        result["accounts_error"] = "No Fireworks account found for this API key"
        return result

    account_id = accounts[0].name.split("/")[-1]
    client = Fireworks(api_key=api_key, account_id=account_id, timeout=60)

    try:
        model = client.models.get(BASE_MODEL_ID, account_id="fireworks")
        details = model.model_dump() if hasattr(model, "model_dump") else dict(model)
        fields = (
            "state",
            "kind",
            "public",
            "tunable",
            "supportsLora",
            "supervisedLoraTunable",
            "supportsServerless",
            "supportsServerlessLora",
            "supportsServerlessTraining",
            "rlLoraTunable",
            "rlTunable",
            "useTrainingV2",
            "contextLength",
            "trainingContextLength",
        )
        result["model"] = {
            field: details.get(field) for field in fields if field in details
        }
        result["model_name"] = details.get("name")
    except (FireworksError, OSError, ValueError) as exc:
        result["model_error"] = f"{type(exc).__name__}: {exc}"

    try:
        loras = list(client.lora.list(page_size=20))
        result["loaded_lora_copies"] = len(loras)
    except (FireworksError, OSError, ValueError) as exc:
        result["lora_list_error"] = f"{type(exc).__name__}: {exc}"

    try:
        models = list(client.models.list(page_size=20))
        result["custom_models"] = len(models)
    except (FireworksError, OSError, ValueError) as exc:
        result["models_list_error"] = f"{type(exc).__name__}: {exc}"

    return result


def availability_report(preflight: dict[str, Any], lora_rank: int) -> dict[str, Any]:
    model_flags = preflight.get("model") or {}
    base_serverless_inference = bool(model_flags.get("supportsServerless"))
    smi_flag = bool(model_flags.get("supportsServerlessLora"))
    return {
        "step_0_base_eval": {
            "chat_completions_serverless_available": base_serverless_inference,
            "path": (
                "Serverless Training SDK sampler (create_sampling_client(base_model=...)) "
                "because public serverless inference is not enabled for muse-glimmer-30b"
            ),
            "billed": True,
            "note": "Sampling the base model is billed per token; not run during --plan.",
        },
        "serverless_lora_load_smi": {
            "supported_per_docs": smi_flag,
            "model_flag_supportsServerlessLora": smi_flag,
            "max_lora_rank": SMI_MAX_LORA_RANK,
            "rank_fits": lora_rank <= SMI_MAX_LORA_RANK,
            "loaded_copies_on_account": preflight.get("loaded_lora_copies"),
            "note": "Loading is a mutation and was not performed; docs say loaded idle adapters have no documented charge.",
        },
        "peft_weights_download": {
            "available_without_request": False,
            "note": (
                "Fireworks docs require emailing support@fireworks.ai with account ID and model ID to enable "
                "model weight download; firectl is not installed on this machine. The adapter alone needs the "
                "exact base model it was trained on for a Hugging Face release."
            ),
        },
        "rlvr_phase": {
            "serverless_rl_documented_for_muse": True,
            "reward_function": "model/bench/verify_bridge.py:score_runes_diff",
            "reward_wrapper": "model/train/rlvr_evaluator.py:evaluate_rollout",
            "blockers": [
                (
                    "Installed fireworks-training-cookbook imports training.utils, which fails with fireworks-ai "
                    "1.2.45 (cannot import AdaptiveConcurrencyController from fireworks.training.sdk.deployment)."
                ),
                (
                    "dataset/out JSONL contains only messages; an RL reward dataset with graph, assertions, "
                    "metrics and records has not been exported yet."
                ),
            ],
        },
    }


def build_plan(args: argparse.Namespace) -> dict[str, Any]:
    dataset_dir = Path(args.dataset_dir)
    if not dataset_dir.is_absolute():
        dataset_dir = (MODEL_ROOT / dataset_dir).resolve()

    train_path = dataset_dir / "sft_train.jsonl"
    val_path = dataset_dir / "sft_val.jsonl"
    train_data = load_dataset(train_path)
    val_data = load_dataset(val_path)
    problems = train_data["problems"] + val_data["problems"]
    if problems:
        raise ValueError("Dataset validation failed:\n" + "\n".join(problems[:50]))

    train_prompts = {
        row["messages"][1]["content"]
        for row in train_data["rows"]
        if len(row["messages"]) > 1
    }
    val_prompts = {
        row["messages"][1]["content"]
        for row in val_data["rows"]
        if len(row["messages"]) > 1
    }
    overlap = len(train_prompts & val_prompts)

    _tokenizer, renderer = load_renderer_with_message()
    train_stats = render_split(renderer, train_data["rows"], args.max_seq_len)
    val_stats = render_split(renderer, val_data["rows"], args.max_seq_len)

    api_key, key_source = load_api_key()
    preflight = preflight_fireworks(api_key)
    costs = estimate_sft_costs(train_stats, val_stats)
    rlvr = estimate_rlvr(train_stats)
    availability = availability_report(preflight, args.lora_rank)
    account = (preflight.get("accounts") or [None])[0]
    account_id = account.split("/")[-1] if isinstance(account, str) else None
    promoted_model = (
        f"accounts/{account_id or '<account>'}/models/{args.output_model_id}"
    )

    train_stats_public = {
        key: value for key, value in train_stats.items() if key != "rendered"
    }
    val_stats_public = {
        key: value for key, value in val_stats.items() if key != "rendered"
    }

    return {
        "mode": "plan (free, no Fireworks resources created)",
        "account": account,
        "base_model": BASE_MODEL,
        "tokenizer": TOKENIZER_MODEL,
        "renderer": RENDERER_NAME,
        "method": "Serverless LoRA SFT (Training API)",
        "surface": "Serverless Training API",
        "training_tier": "paid (Muse Glimmer 30B has no free tier; starter promotion ended 2026-12-08)",
        "api_key": {
            "present": bool(api_key),
            "source": key_source,
            "characters": len(api_key),
        },
        "dataset": {
            "train": {
                "path": str(train_path),
                "rows": train_data["row_count"],
                "sha256": train_data["sha256"],
            },
            "val": {
                "path": str(val_path),
                "rows": val_data["row_count"],
                "sha256": val_data["sha256"],
            },
            "schema_valid": True,
            "train_val_prompt_overlap": overlap,
        },
        "tokenization": {
            "train": train_stats_public,
            "val": val_stats_public,
            "max_seq_len": args.max_seq_len,
            "oversized_rows": len(train_stats["oversized_rows"]),
            "empty_loss_rows": len(train_stats["empty_loss_rows"]),
        },
        "parameters": {
            "run_id": args.run_id,
            "output_model_id": args.output_model_id,
            "promoted_model": promoted_model,
            "lora_rank": args.lora_rank,
            "lora_alpha": args.lora_alpha,
            "lora_targets": {
                "train_mlp": True,
                "train_attn": True,
                "train_unembed": True,
            },
            "epochs_default": args.epochs,
            "batch_size": args.batch_size,
            "learning_rate": args.learning_rate,
            "max_seq_len": args.max_seq_len,
            "seed": args.seed,
            "train_on": "last_assistant_turn",
            "loss": "cross_entropy",
            "optimizer": {
                "beta1": 0.9,
                "beta2": 0.999,
                "eps": 1e-8,
                "weight_decay": 0.0,
                "grad_clip_norm": 1.0,
            },
            "emit_grad_norm_metrics": True,
            "platform_resolved_defaults": "unknown before create",
        },
        "cost": costs,
        "rlvr_estimate": rlvr,
        "preflight": preflight,
        "availability": availability,
    }


def load_renderer_with_message() -> tuple[Any, Any]:
    try:
        return load_renderer()
    except RuntimeError as exc:
        raise SystemExit(str(exc)) from exc


def print_plan(plan: dict[str, Any], epochs: int) -> None:
    print(json.dumps(plan, indent=2))
    epoch_cost = plan["cost"]["sft_train"][str(epochs)]
    print("\n=== SFT cost summary ===")
    for label, entry in plan["cost"]["sft_train"].items():
        print(
            f"  {label} epoch(s): {entry['trainer_tokens']:,} trainer tokens -> "
            f"${entry['point_usd']:.2f} (planning range ${entry['planning_range']['low_usd']:.2f}-"
            f"${entry['planning_range']['high_usd']:.2f}); "
            f"loss-weighted tokens only ${entry['loss_weighted_tokens_only']['point_usd']:.2f}"
        )
    validation = plan["cost"]["validation_sampling"]
    print(
        f"  validation sampling (base + tuned, {validation['rows']} rows): "
        f"${validation['base_plus_tuned_estimated_usd']:.2f} estimated, "
        f"${validation['base_plus_tuned_max_usd']:.2f} max"
    )
    print(
        f"  selected {epochs} epoch(s): ${epoch_cost['point_usd']:.2f} "
        f"(range ${epoch_cost['planning_range']['low_usd']:.2f}-${epoch_cost['planning_range']['high_usd']:.2f})"
    )
    print(
        "  pricing source:",
        plan["cost"]["pricing_source"],
        "fetched",
        plan["cost"]["pricing_fetched_at_utc"],
    )


def confirm_paid_run(plan: dict[str, Any], epochs: int) -> bool:
    epoch_cost = plan["cost"]["sft_train"][str(epochs)]
    print("\n=== Confirmation required ===")
    print(f"Base model: {plan['base_model']}")
    print(
        f"LoRA rank: {plan['parameters']['lora_rank']}, alpha: {plan['parameters']['lora_alpha']}"
    )
    print(f"Epochs: {epochs}, trainer tokens: {epoch_cost['trainer_tokens']:,}")
    print(
        f"Exact estimated training cost: ${epoch_cost['point_usd']:.2f} "
        f"(planning range ${epoch_cost['planning_range']['low_usd']:.2f}-"
        f"${epoch_cost['planning_range']['high_usd']:.2f})"
    )
    print("Promoted model:", plan["parameters"]["promoted_model"])
    answer = input("Type 'yes' to start this paid Fireworks Serverless Training run: ")
    return answer.strip().lower() == "yes"


def run_training(args: argparse.Namespace, plan: dict[str, Any], api_key: str) -> int:
    from fireworks import FireworksError
    from fireworks.training import sdk
    from fireworks.training.sdk import FiretitanServiceClient, FireworksClient
    from training.renderer import TrainOnWhat

    tokenizer, renderer = load_renderer()
    dataset_dir = Path(args.dataset_dir)
    if not dataset_dir.is_absolute():
        dataset_dir = (MODEL_ROOT / dataset_dir).resolve()
    train_data = load_dataset(dataset_dir / "sft_train.jsonl")

    datums = []
    for row in train_data["rows"]:
        model_input, weights = renderer.build_supervised_example(
            row["messages"],
            train_on_what=TrainOnWhat.LAST_ASSISTANT_TURN,
        )
        tokens = [int(token) for token in model_input.to_ints()]
        weight_list = [float(weight) for weight in weights.tolist()]
        if len(tokens) > args.max_seq_len:
            continue
        if len(tokens) < 2 or not any(weight > 0 for weight in weight_list[1:]):
            continue
        datum = sdk.Datum(
            model_input=sdk.ModelInput.from_ints(tokens[:-1]),
            loss_fn_inputs={"target_tokens": tokens[1:], "weights": weight_list[1:]},
        )
        datums.append(datum)

    log_dir = Path(args.log_dir)
    if not log_dir.is_absolute():
        log_dir = (MODEL_ROOT / log_dir).resolve()
    log_dir.mkdir(parents=True, exist_ok=True)
    log_path = log_dir / f"{args.run_id}-metrics.jsonl"

    service = FiretitanServiceClient(api_key=api_key, base_url=SERVERLESS_BASE_URL)
    promoted_model: str | None = None
    try:
        enable_retry = getattr(service, "_enable_serverless_supervised_409_retry", None)
        if enable_retry is not None:
            enable_retry()
        training_client = service.create_lora_training_client(
            base_model=BASE_MODEL,
            rank=args.lora_rank,
            alpha=args.lora_alpha,
            train_mlp=True,
            train_attn=True,
            train_unembed=True,
            training_tier="paid",
        )
        adam = sdk.AdamParams(
            learning_rate=args.learning_rate,
            beta1=0.9,
            beta2=0.999,
            eps=1e-8,
            weight_decay=0.0,
            grad_clip_norm=1.0,
        )
        rng = random.Random(args.seed)
        step = 0
        final_loss = None
        with log_path.open("a", encoding="utf-8") as log:
            for epoch in range(args.epochs):
                order = list(range(len(datums)))
                rng.shuffle(order)
                for start in range(0, len(order), args.batch_size):
                    step += 1
                    batch = [
                        datums[index]
                        for index in order[start : start + args.batch_size]
                    ]
                    fb = training_client.forward_backward(
                        batch, "cross_entropy"
                    ).result()
                    opt = training_client.optim_step(
                        adam, emit_grad_norm_metrics=True
                    ).result()
                    metrics = dict(getattr(fb, "metrics", None) or {})
                    tokens = (
                        metrics.get("response_tokens")
                        or metrics.get("num_loss_tokens")
                        or 1.0
                    )
                    loss = metrics.get("loss:sum", 0.0) / max(float(tokens), 1.0)
                    final_loss = loss
                    grad = {
                        k: v
                        for k, v in (getattr(opt, "metrics", None) or {}).items()
                        if "grad" in k
                    }
                    row = {
                        "step": step,
                        "epoch": epoch + 1,
                        "loss": round(loss, 4),
                        **grad,
                    }
                    log.write(json.dumps(row) + "\n")
                    log.flush()
                    print(json.dumps(row), flush=True)

        snapshot = (
            training_client.save_weights_for_sampler("runes-sft-tuned").result().path
        )
        print(f"Saved sampler checkpoint: {snapshot}", flush=True)

        fw = FireworksClient(api_key=api_key, base_url=FIREWORKS_BASE_URL)
        session_name = service.training_session_name
        checkpoints = fw.list_training_session_checkpoints(session_name)
        promotable = [
            row
            for row in checkpoints
            if row.get("promotable")
            and "runes-sft-tuned"
            in (row.get("checkpointName") or row.get("name") or "")
        ]
        if promotable:
            target = max(promotable, key=lambda row: row.get("createTime", ""))
            fw.promote_session_checkpoint(
                name=target["name"],
                output_model_id=args.output_model_id,
                base_model=BASE_MODEL,
            )
            account_id = fw.account_id
            promoted_model = f"accounts/{account_id}/models/{args.output_model_id}"
            print(f"Promoted model: {promoted_model}", flush=True)
        else:
            print(
                "No promotable tuned checkpoint found; adapter stays session-only.",
                flush=True,
            )

        print(
            json.dumps(
                {
                    "steps": step,
                    "final_loss": final_loss,
                    "promoted_model": promoted_model,
                    "log": str(log_path),
                    "tokenizer": tokenizer.name_or_path
                    if hasattr(tokenizer, "name_or_path")
                    else TOKENIZER_MODEL,
                },
                indent=2,
            )
        )
    finally:
        delete_session = getattr(service, "delete_training_session", None)
        if delete_session is not None:
            try:
                delete_session()
            except (FireworksError, OSError, RuntimeError) as exc:
                print(
                    f"Could not release training session: {type(exc).__name__}: {exc}",
                    file=sys.stderr,
                )
        service.close()
    return 0


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Plan (free) or run (paid, confirmed) Fireworks Serverless LoRA SFT for Runes-1 on Muse Glimmer 30B"
    )
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument(
        "--plan",
        action="store_true",
        help="Free dry run: validate data, count tokens, estimate cost",
    )
    mode.add_argument(
        "--run",
        action="store_true",
        help="Start the paid Serverless Training run after confirmation",
    )
    parser.add_argument("--dataset-dir", default=str(DEFAULT_DATASET_DIR))
    parser.add_argument("--run-id", default=DEFAULT_RUN_ID)
    parser.add_argument("--output-model-id", default=DEFAULT_OUTPUT_MODEL_ID)
    parser.add_argument("--epochs", type=int, default=DEFAULT_EPOCHS)
    parser.add_argument("--lora-rank", type=int, default=DEFAULT_LORA_RANK)
    parser.add_argument("--lora-alpha", type=int, default=DEFAULT_LORA_ALPHA)
    parser.add_argument("--batch-size", type=int, default=DEFAULT_BATCH_SIZE)
    parser.add_argument("--learning-rate", type=float, default=DEFAULT_LEARNING_RATE)
    parser.add_argument("--max-seq-len", type=int, default=DEFAULT_MAX_SEQ_LEN)
    parser.add_argument("--seed", type=int, default=DEFAULT_SEED)
    parser.add_argument("--log-dir", default=str(MODEL_ROOT / ".cache" / "fireworks"))
    args = parser.parse_args(argv)

    if args.epochs < 1:
        parser.error("--epochs must be >= 1")
    if args.lora_rank < 1:
        parser.error("--lora-rank must be >= 1")
    if args.batch_size < 1:
        parser.error("--batch-size must be >= 1")
    if not MODEL_ID_RE.match(args.output_model_id):
        parser.error(
            "--output-model-id must be 1-63 chars of lowercase a-z, 0-9, or hyphen"
        )
    return args


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    try:
        plan = build_plan(args)
    except (FileNotFoundError, ValueError) as exc:
        print(f"Plan failed: {exc}", file=sys.stderr)
        return 2

    oversized = plan["tokenization"]["oversized_rows"]
    if oversized:
        print(
            f"Plan failed: {oversized} train rows exceed --max-seq-len {args.max_seq_len}",
            file=sys.stderr,
        )
        return 2

    print_plan(plan, args.epochs)

    if args.plan:
        return 0

    api_key, _ = load_api_key()
    if not api_key:
        print(
            "Run failed: FIREWORKS_API_KEY not found in environment or framework/.env",
            file=sys.stderr,
        )
        return 2
    if not confirm_paid_run(plan, args.epochs):
        print("Aborted; no Fireworks API call was made.")
        return 0

    return run_training(args, plan, api_key)


if __name__ == "__main__":
    raise SystemExit(main())
