#!/usr/bin/env python3
"""Score GRPO rollouts locally with TypeScript runes.verify() and compute group advantages."""

from __future__ import annotations

import argparse
import json
import statistics
import sys
from pathlib import Path
from typing import Any

SCRIPT_DIR = Path(__file__).resolve().parent
MODEL_ROOT = Path(__file__).resolve().parents[2]
for path in (SCRIPT_DIR, MODEL_ROOT):
    if str(path) not in sys.path:
        sys.path.insert(0, str(path))

from huggingface_hub import HfApi, hf_hub_download
from huggingface_hub.errors import RepositoryNotFoundError
from text_cleanup import clean_output

from bench.prompts import extract_json_object
from bench.verify_bridge import VerifyBridgeResult, verify_and_apply_batch

JSON_VALID_WEIGHT = 0.25
JSON_PARTIAL_CREDIT = 0.10
PURE_JSON_WEIGHT = 0.10
VERIFY_WEIGHT = 0.35
NON_EMPTY_WEIGHT = 0.10
PARSIMONY_WEIGHT = 0.20
DATASET_REPO = "bartdarebel/runes-1-dataset"


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Score GRPO rollouts locally and compute normalized advantages"
    )
    parser.add_argument("--raw-rollouts-file", default="")
    parser.add_argument("--rollout-repo", default=DATASET_REPO)
    parser.add_argument("--rollout-subdir", default="grpo")
    parser.add_argument(
        "--prompts-file",
        default=str(MODEL_ROOT / "dataset" / "out" / "rlvr_prompts.jsonl"),
    )
    parser.add_argument("--prompts-repo", default=DATASET_REPO)
    parser.add_argument(
        "--output-file",
        default=str(MODEL_ROOT / "dataset" / "out" / "grpo_scored.jsonl"),
    )
    parser.add_argument("--dataset-repo", default=DATASET_REPO)
    parser.add_argument("--group-size", type=int, default=4)
    parser.add_argument("--min-std", type=float, default=1e-6)
    parser.add_argument("--verify-chunk-size", type=int, default=100)
    parser.add_argument("--no-upload", action="store_true")
    args = parser.parse_args()
    if args.group_size < 1:
        parser.error("--group-size must be >= 1")
    if args.min_std < 0:
        parser.error("--min-std must be >= 0")
    if args.verify_chunk_size < 1:
        parser.error("--verify-chunk-size must be >= 1")
    return args


def load_jsonl(path: Path) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    with path.open("r", encoding="utf-8") as handle:
        for line in handle:
            if line.strip():
                rows.append(json.loads(line))
    return rows


def write_jsonl(path: Path, rows: list[dict[str, Any]]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8") as handle:
        for row in rows:
            handle.write(json.dumps(row, ensure_ascii=False) + "\n")


def resolve_rollout_subdir(rollout_subdir: str) -> str:
    return rollout_subdir.strip("/") if rollout_subdir else "grpo"


def load_prompts(args: argparse.Namespace) -> list[dict[str, Any]]:
    path = Path(args.prompts_file)
    if not path.is_file():
        downloaded = hf_hub_download(
            repo_id=args.prompts_repo,
            filename="rlvr_prompts.jsonl",
            repo_type="dataset",
        )
        path = Path(downloaded)
    return load_jsonl(path)


def load_rollouts(args: argparse.Namespace) -> list[dict[str, Any]]:
    if args.raw_rollouts_file:
        return load_jsonl(Path(args.raw_rollouts_file))
    subdir = resolve_rollout_subdir(args.rollout_subdir)
    downloaded = hf_hub_download(
        repo_id=args.rollout_repo,
        filename=f"{subdir}/raw_rollouts.jsonl",
        repo_type="dataset",
    )
    return load_jsonl(Path(downloaded))


def ensure_private_dataset_repo(api: HfApi, repo_id: str) -> None:
    try:
        info = api.repo_info(repo_id=repo_id, repo_type="dataset")
    except RepositoryNotFoundError:
        info = None
    if info is None:
        api.create_repo(
            repo_id=repo_id, repo_type="dataset", private=True, exist_ok=True
        )
        return
    if not getattr(info, "private", False):
        raise RuntimeError(
            f"Dataset repo {repo_id} exists and is public; refusing to upload GRPO data there"
        )


def schema_check_passed(verify_result: VerifyBridgeResult | None) -> bool:
    if verify_result is None or not verify_result.verification:
        return False
    for check in verify_result.verification.get("checks", []):
        if check.get("name") == "schema" and check.get("status") == "passed":
            return True
    return False


def failed_check_names(verify_result: VerifyBridgeResult | None) -> list[str]:
    if verify_result is None or not verify_result.verification:
        return []
    failed: list[str] = []
    for check in verify_result.verification.get("checks", []):
        if check.get("status") != "passed":
            name = str(check.get("name", "unknown"))
            if name not in failed:
                failed.append(name)
    return failed


def verify_errors(verify_result: VerifyBridgeResult | None) -> list[str]:
    errors: list[str] = []
    if verify_result is None:
        return errors
    if verify_result.verification and verify_result.verification.get("errors"):
        for err in verify_result.verification["errors"]:
            errors.append(
                f"[{err.get('check')}/{err.get('code')}] {err.get('path')}: {err.get('message')}"
            )
    elif verify_result.error:
        errors.append(
            f"[{verify_result.error.get('code')}] {verify_result.error.get('message')}"
        )
    return errors


def score_components(
    parsed: dict[str, Any] | None,
    is_pure: bool,
    verify_result: VerifyBridgeResult | None,
    max_expected_ops: int | None,
) -> dict[str, Any]:
    if parsed is None:
        return {
            "reward": 0.0,
            "json_valid": False,
            "pure_json": False,
            "verify_ok": False,
            "non_empty": False,
            "ops_count": 0,
            "parsimony_ok": False,
            "parsimony_ratio": 0.0,
            "failed_checks": [],
            "errors": ["output_not_json"],
        }

    ops = parsed.get("ops")
    ops_list = ops if isinstance(ops, list) else []
    ops_count = len(ops_list)
    summary = parsed.get("summary")
    summary_text = summary if isinstance(summary, str) else ""
    json_valid = schema_check_passed(verify_result)
    pure_json = bool(is_pure)
    verify_ok = bool(verify_result is not None and verify_result.ok)
    non_empty = ops_count > 0 and bool(summary_text.strip())

    if ops_count == 0:
        parsimony_ratio = 0.0
    elif max_expected_ops is None or ops_count <= max_expected_ops:
        parsimony_ratio = 1.0
    else:
        excess = ops_count - max_expected_ops
        parsimony_ratio = max(0.0, 1.0 - excess / max(max_expected_ops, 1))
    parsimony_ok = ops_count > 0 and (
        max_expected_ops is None or ops_count <= max_expected_ops
    )

    json_component = JSON_VALID_WEIGHT if json_valid else JSON_PARTIAL_CREDIT
    pure_component = PURE_JSON_WEIGHT if pure_json else 0.0
    verify_component = VERIFY_WEIGHT if verify_ok else 0.0
    non_empty_component = NON_EMPTY_WEIGHT if non_empty else 0.0
    parsimony_component = PARSIMONY_WEIGHT * parsimony_ratio
    reward = round(
        min(
            1.0,
            json_component
            + pure_component
            + verify_component
            + non_empty_component
            + parsimony_component,
        ),
        4,
    )

    errors = verify_errors(verify_result)
    if not non_empty:
        errors.append("empty_diff")
    if not parsimony_ok and ops_count > 0 and max_expected_ops is not None:
        errors.append(f"ops_exceed_max:{ops_count}>{max_expected_ops}")

    return {
        "reward": reward,
        "json_valid": json_valid,
        "pure_json": pure_json,
        "verify_ok": verify_ok,
        "non_empty": non_empty,
        "ops_count": ops_count,
        "parsimony_ok": parsimony_ok,
        "parsimony_ratio": round(parsimony_ratio, 4),
        "failed_checks": failed_check_names(verify_result),
        "errors": errors,
    }


def score_rollouts(
    rollouts: list[dict[str, Any]],
    prompts_by_id: dict[str, dict[str, Any]],
    *,
    verify_chunk_size: int = 100,
    verify_fn: Any = verify_and_apply_batch,
) -> list[dict[str, Any]]:
    prepared: list[dict[str, Any]] = []
    verify_items: list[dict[str, Any]] = []
    verify_positions: list[int] = []

    for row in rollouts:
        prompt_id = row["id"]
        prompt = prompts_by_id.get(prompt_id)
        if prompt is None:
            raise ValueError(f"Rollout references unknown prompt id: {prompt_id}")
        cleaned = row.get("cleaned_output")
        if not isinstance(cleaned, str):
            cleaned = clean_output(str(row.get("raw_output", "")))
        parsed, is_pure = extract_json_object(cleaned)
        prepared.append(
            {
                "row": row,
                "prompt": prompt,
                "cleaned": cleaned,
                "parsed": parsed,
                "is_pure": is_pure,
            }
        )
        if parsed is not None:
            verify_positions.append(len(prepared) - 1)
            verify_items.append(
                {
                    "graph": prompt["graph"],
                    "diff": parsed,
                    "metrics": prompt.get("metrics"),
                    "records": prompt.get("records"),
                }
            )

    verify_results: dict[int, VerifyBridgeResult] = {}
    for start in range(0, len(verify_items), verify_chunk_size):
        chunk_items = verify_items[start : start + verify_chunk_size]
        chunk_positions = verify_positions[start : start + verify_chunk_size]
        results = verify_fn(chunk_items)
        for position, result in zip(chunk_positions, results, strict=True):
            verify_results[position] = result

    scored: list[dict[str, Any]] = []
    for index, item in enumerate(prepared):
        row = item["row"]
        prompt = item["prompt"]
        components = score_components(
            item["parsed"],
            item["is_pure"],
            verify_results.get(index),
            prompt.get("max_expected_ops"),
        )
        messages = list(prompt["messages"]) + [
            {"role": "assistant", "content": item["cleaned"]}
        ]
        scored.append(
            {
                "id": row["id"],
                "domain": prompt.get("domain", row.get("domain")),
                "tier": prompt.get("tier", row.get("tier")),
                "rollout_index": row.get("rollout_index", 0),
                "messages": messages,
                "raw_output": row.get("raw_output", ""),
                "cleaned_output": item["cleaned"],
                "max_expected_ops": prompt.get("max_expected_ops"),
                "completion_tokens": row.get("completion_tokens"),
                **components,
            }
        )
    return scored


def compute_group_advantages(
    rows: list[dict[str, Any]],
    *,
    group_size: int = 4,
    min_std: float = 1e-6,
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    groups: dict[str, list[dict[str, Any]]] = {}
    for row in rows:
        groups.setdefault(row["id"], []).append(row)

    advantages: dict[tuple[str, int], dict[str, float]] = {}
    groups_with_variance = 0
    groups_zero_variance = 0
    for prompt_id, group in groups.items():
        rewards = [float(row["reward"]) for row in group]
        mean_reward = statistics.fmean(rewards) if rewards else 0.0
        std_reward = statistics.pstdev(rewards) if len(rewards) > 1 else 0.0
        if len(group) < 2 or std_reward < min_std:
            groups_zero_variance += 1
            continue
        groups_with_variance += 1
        for row in group:
            advantage = (float(row["reward"]) - mean_reward) / (std_reward + 1e-6)
            key = (prompt_id, int(row.get("rollout_index", 0)))
            advantages[key] = {
                "advantage": round(advantage, 6),
                "group_mean": round(mean_reward, 6),
                "group_std": round(std_reward, 6),
            }

    kept_rows: list[dict[str, Any]] = []
    for row in rows:
        key = (row["id"], int(row.get("rollout_index", 0)))
        if key not in advantages:
            continue
        enriched = dict(row)
        enriched.update(advantages[key])
        kept_rows.append(enriched)

    stats = {
        "groups_total": len(groups),
        "groups_with_variance": groups_with_variance,
        "groups_zero_variance": groups_zero_variance,
        "kept_rollouts": len(kept_rows),
        "dropped_rollouts": len(rows) - len(kept_rows),
        "group_size": group_size,
        "min_std": min_std,
    }
    return kept_rows, stats


def build_stats(
    scored: list[dict[str, Any]],
    kept: list[dict[str, Any]],
    advantage_stats: dict[str, Any],
) -> dict[str, Any]:
    total = len(scored)
    rewards = [row["reward"] for row in scored]
    kept_rewards = [row["reward"] for row in kept]
    verify_pass_rate = (
        round(sum(row["verify_ok"] for row in scored) / total, 4) if total else 0.0
    )
    return {
        "total_rollouts": total,
        "unique_prompts": len({row["id"] for row in scored}),
        "json_valid_rate": round(sum(row["json_valid"] for row in scored) / total, 4)
        if total
        else 0.0,
        "pure_json_rate": round(sum(row["pure_json"] for row in scored) / total, 4)
        if total
        else 0.0,
        "verify_pass_rate": verify_pass_rate,
        "pass_rate": verify_pass_rate,
        "non_empty_rate": round(sum(row["non_empty"] for row in scored) / total, 4)
        if total
        else 0.0,
        "parsimony_rate": round(sum(row["parsimony_ok"] for row in scored) / total, 4)
        if total
        else 0.0,
        "mean_reward": round(statistics.fmean(rewards), 4) if rewards else 0.0,
        "mean_reward_kept": round(statistics.fmean(kept_rewards), 4)
        if kept_rewards
        else 0.0,
        "mean_advantage": round(statistics.fmean([row["advantage"] for row in kept]), 6)
        if kept
        else 0.0,
        **advantage_stats,
    }


def main() -> int:
    args = parse_args()
    prompts = load_prompts(args)
    prompts_by_id = {row["id"]: row for row in prompts}
    rollouts = load_rollouts(args)
    scored = score_rollouts(
        rollouts,
        prompts_by_id,
        verify_chunk_size=args.verify_chunk_size,
    )
    kept, advantage_stats = compute_group_advantages(
        scored, group_size=args.group_size, min_std=args.min_std
    )
    stats = build_stats(scored, kept, advantage_stats)

    output_path = Path(args.output_file)
    write_jsonl(output_path, kept)
    stats_path = output_path.with_name(f"{output_path.stem}_stats.json")
    stats_path.write_text(json.dumps(stats, indent=2), encoding="utf-8")
    print(json.dumps(stats, indent=2))

    if not args.no_upload:
        api = HfApi()
        ensure_private_dataset_repo(api, args.dataset_repo)
        api.upload_file(
            path_or_fileobj=str(output_path),
            path_in_repo=output_path.name,
            repo_id=args.dataset_repo,
            repo_type="dataset",
            commit_message="Add Runes-1 GRPO scored rollouts",
        )
        api.upload_file(
            path_or_fileobj=str(stats_path),
            path_in_repo=stats_path.name,
            repo_id=args.dataset_repo,
            repo_type="dataset",
            commit_message="Add Runes-1 GRPO scoring stats",
        )
        print(
            json.dumps(
                {
                    "event": "uploaded",
                    "repo": args.dataset_repo,
                    "files": [output_path.name, stats_path.name],
                }
            )
        )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
