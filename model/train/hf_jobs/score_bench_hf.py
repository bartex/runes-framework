#!/usr/bin/env python3
"""Score HF Jobs runes-bench raw outputs locally with the deterministic TypeScript verify-cli.ts."""

from __future__ import annotations

import argparse
import json
import re
import statistics
import sys
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

MODEL_ROOT = Path(__file__).resolve().parents[2]
if str(MODEL_ROOT) not in sys.path:
    sys.path.insert(0, str(MODEL_ROOT))

from bench.scenarios import RUNES_BENCH_SCENARIOS
from bench.verify_bridge import score_runes_diff

REASONING_CHANNEL_RE = re.compile(
    r"(?:<\|start\|>)?\s*(?:assistant\s+)?to=self\s*<\|message\|>.*?<\|eom\|>",
    re.DOTALL,
)
ASSISTANT_HEADER_RE = re.compile(
    r"^\s*(?:<\|start\|>)?\s*(?:assistant\s+)?to=(?:user|self)\s*<\|message\|>\s*"
)
THINK_RE = re.compile(r"<think>.*?</think>", re.DOTALL)
SPECIAL_TOKEN_RE = re.compile(r"<\|[^>]+\|>")


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Score runes-bench raw outputs from HF Jobs locally"
    )
    parser.add_argument("--label", required=True)
    parser.add_argument(
        "--results-file", default="", help="Local raw_outputs.jsonl (skips HF download)"
    )
    parser.add_argument("--repo", default="bartdarebel/runes-1-30b")
    parser.add_argument(
        "--results-subdir", default="", help="Defaults to bench/<label>"
    )
    parser.add_argument("--output-dir", default=str(MODEL_ROOT / "bench" / "results"))
    args = parser.parse_args()
    return args


def clean_output(raw_output: str) -> str:
    text = REASONING_CHANNEL_RE.sub("", raw_output)
    text = THINK_RE.sub("", text)
    text = ASSISTANT_HEADER_RE.sub("", text)
    text = SPECIAL_TOKEN_RE.sub("", text)
    return text.strip()


def resolve_results_subdir(results_subdir: str, label: str) -> str:
    if results_subdir:
        return results_subdir.strip("/")
    return f"bench/{label}"


def load_raw_outputs(args: argparse.Namespace) -> list[dict[str, Any]]:
    if args.results_file:
        path = Path(args.results_file)
    else:
        from huggingface_hub import hf_hub_download

        subdir = resolve_results_subdir(args.results_subdir, args.label)
        path = Path(
            hf_hub_download(
                repo_id=args.repo,
                filename=f"{subdir}/raw_outputs.jsonl",
                repo_type="model",
            )
        )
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


def main() -> int:
    args = parse_args()
    scenarios = {scenario.id: scenario for scenario in RUNES_BENCH_SCENARIOS}
    raw_rows = load_raw_outputs(args)
    results: list[dict[str, Any]] = []
    missing: list[str] = []

    for row in raw_rows:
        scenario = scenarios.get(row["id"])
        if scenario is None:
            continue
        cleaned = clean_output(row.get("raw_output", ""))
        reward = score_runes_diff(
            graph=scenario.graph,
            raw_output=cleaned,
            assertions=scenario.assertions,
            metrics=scenario.metrics,
            records=scenario.records,
            max_expected_ops=scenario.max_expected_ops,
        )
        results.append(
            {
                "id": scenario.id,
                "domain": scenario.domain,
                "tier": scenario.tier,
                "title": scenario.title,
                "reward": reward.total,
                "json_valid": reward.json_valid,
                "pure_json": reward.pure_json,
                "verify_ok": reward.verify_ok,
                "intent_passed": reward.intent_passed,
                "intent_total": reward.intent_total,
                "intent_all_passed": reward.verify_ok
                and reward.intent_passed == reward.intent_total,
                "latency_ms": row.get("latency_ms", 0.0),
                "prompt_tokens": row.get("prompt_tokens", 0),
                "completion_tokens": row.get("completion_tokens", 0),
                "tokens_per_sec": row.get("tokens_per_sec", 0.0),
                "errors": reward.errors,
                "raw_output": row.get("raw_output", ""),
                "cleaned_output": cleaned,
            }
        )

    seen_ids = {item["id"] for item in results}
    for scenario_id in scenarios:
        if scenario_id not in seen_ids:
            missing.append(scenario_id)

    total = len(results)
    if total == 0:
        raise SystemExit("No results matched runes-bench scenario IDs")
    latencies = [item["latency_ms"] for item in results if item["latency_ms"] > 0]
    speeds = [item["tokens_per_sec"] for item in results if item["tokens_per_sec"] > 0]
    completion_counts = [
        item["completion_tokens"] for item in results if item["completion_tokens"] > 0
    ]
    by_tier: dict[str, dict[str, Any]] = {}
    for tier in sorted({item["tier"] for item in results}):
        tier_rows = [item for item in results if item["tier"] == tier]
        by_tier[tier] = {
            "count": len(tier_rows),
            "verify_pass_rate": round(
                sum(item["verify_ok"] for item in tier_rows) / len(tier_rows), 4
            ),
            "intent_pass_rate": round(
                sum(item["intent_all_passed"] for item in tier_rows) / len(tier_rows), 4
            ),
            "mean_reward": round(
                statistics.mean(item["reward"] for item in tier_rows), 4
            ),
        }

    summary = {
        "label": f"hf_{args.label}",
        "source": "hf_jobs",
        "adapter_label": args.label,
        "timestamp_utc": datetime.now(UTC).isoformat(),
        "total_scenarios": total,
        "missing_scenarios": missing,
        "json_valid_rate": round(
            sum(item["json_valid"] for item in results) / total, 4
        ),
        "verify_pass_rate": round(
            sum(item["verify_ok"] for item in results) / total, 4
        ),
        "intent_pass_rate": round(
            sum(item["intent_all_passed"] for item in results) / total, 4
        ),
        "mean_reward": round(statistics.mean(item["reward"] for item in results), 4),
        "p50_latency_ms": round(statistics.median(latencies), 1) if latencies else 0.0,
        "p95_latency_ms": round(percentile(latencies, 0.95), 1),
        "mean_tokens_per_sec": round(statistics.mean(speeds), 1) if speeds else 0.0,
        "avg_completion_tokens": round(statistics.mean(completion_counts), 1)
        if completion_counts
        else 0.0,
        "by_tier": by_tier,
    }

    out_dir = Path(args.output_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    timestamp = datetime.now(UTC).strftime("%Y%m%dT%H%M%SZ")
    out_path = out_dir / f"{timestamp}_hf_{args.label}.json"
    out_path.write_text(
        json.dumps({"summary": summary, "results": results}, indent=2), encoding="utf-8"
    )

    for index, item in enumerate(results, start=1):
        status = (
            "PASS"
            if item["intent_all_passed"]
            else ("VERIFY_ONLY" if item["verify_ok"] else "FAIL")
        )
        print(
            f"[{index:02d}/{total:02d}] {item['id']:32s} {item['tier']} {status:11s} "
            f"R={item['reward']:.2f} {item['latency_ms']:7.1f}ms"
        )
    print("\n=== SUMMARY ===")
    print(json.dumps(summary, indent=2))
    print(f"Saved evidence -> {out_path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
