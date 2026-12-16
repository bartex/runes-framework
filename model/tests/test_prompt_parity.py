"""Byte-for-byte parity between the TypeScript runtime prompts and the Python bench/dataset prompts."""

from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path
from typing import Any

MODEL_ROOT = Path(__file__).resolve().parents[1]
FRAMEWORK_DIR = MODEL_ROOT.parent / "framework"
if str(MODEL_ROOT) not in sys.path:
    sys.path.insert(0, str(MODEL_ROOT))

from bench.prompts import (
    SYSTEM_PROMPT,
    format_live_metric_line,
    format_live_metrics,
    format_user_prompt,
    inspect_graph,
)
from bench.scenarios import INDUSTRIAL_GRAPH

PARITY_REQUEST = "Add a work orders module"
PARITY_CONTEXT = {
    "selected_rune_id": "block_temperature_trend",
    "selected_record_id": "alarm-0001",
    "selected_entity_id": "alarm",
    "active_view": "dashboard",
}


def load_dump() -> dict[str, Any]:
    completed = subprocess.run(
        ["npm", "--prefix", str(FRAMEWORK_DIR), "run", "--silent", "dump:parity"],
        check=True,
        capture_output=True,
        text=True,
        timeout=180,
    )
    return json.loads(completed.stdout)


def live_metric_lines(dump: dict[str, Any]) -> list[str]:
    lines: list[str] = []
    for summary in dump["industrialLiveMetrics"]:
        lines.append(
            format_live_metric_line(
                metric_key=summary["metricKey"],
                latest=summary["latest"],
                asset_label=summary["assetLabel"],
                asset_count=summary["assetCount"],
                unit=summary["unit"],
                threshold=summary["threshold"],
                block_ids=summary["blockIds"],
            )
        )
    return lines


def first_difference(left: str, right: str) -> str:
    for index, (a, b) in enumerate(zip(left, right)):
        if a != b:
            start = max(0, index - 60)
            return f"at char {index}:\n  python: {left[start:index + 60]!r}\n  ts:     {right[start:index + 60]!r}"
    return f"length differs: python={len(left)} ts={len(right)}"


def assert_equal(label: str, python_value: Any, ts_value: Any) -> None:
    if python_value == ts_value:
        print(f"PASS {label}")
        return

    if isinstance(python_value, str) and isinstance(ts_value, str):
        raise AssertionError(f"FAIL {label} {first_difference(python_value, ts_value)}")

    raise AssertionError(f"FAIL {label}\n  python: {python_value!r}\n  ts:     {ts_value!r}")


def run_tests() -> None:
    dump = load_dump()

    if not SYSTEM_PROMPT:
        raise AssertionError("FAIL system prompt is empty")
    assert_equal("system prompt", SYSTEM_PROMPT, dump["systemPrompt"])

    assert_equal("industrial graph", INDUSTRIAL_GRAPH, dump["industrialGraph"])

    metric_lines = live_metric_lines(dump)
    assert_equal("metrics_live text", format_live_metrics(metric_lines), dump["industrialLiveMetricsText"])

    snapshot = inspect_graph(
        dump["industrialGraph"],
        dump["industrialMetrics"],
        metric_summaries=metric_lines,
    )
    assert_equal("inspect snapshot", snapshot, dump["industrialSnapshot"])

    user_message = format_user_prompt(
        dump["industrialGraph"],
        PARITY_REQUEST,
        metrics=dump["industrialMetrics"],
        active_context=PARITY_CONTEXT,
        include_dom_tree=False,
        metric_summaries=metric_lines,
    )
    assert_equal("user message", user_message, dump["industrialUserMessage"])

    surfaced = json.loads(json.dumps(dump["industrialGraph"]))
    surfaced["surfaces"] = {"block_temperature_trend": {"hidden": True, "emphasis": "muted"}}
    surfaced_snapshot = inspect_graph(surfaced, dump["industrialMetrics"], metric_summaries=metric_lines)

    checks = {
        "hidden renders as lowercase true": "block_temperature_trend{hidden=true emphasis=muted}"
        in surfaced_snapshot,
        "no Python True leaks": "hidden=True" not in surfaced_snapshot,
        "degree sign is not escaped": "°C" in surfaced_snapshot and "\\u00b0" not in surfaced_snapshot,
        "config JSON is compact": 'where={"status":"open"}' in surfaced_snapshot,
    }
    for label, passed in checks.items():
        if not passed:
            raise AssertionError(f"FAIL regression: {label}")
        print(f"PASS regression: {label}")

    print("ALL PROMPT PARITY TESTS PASSED")


if __name__ == "__main__":
    run_tests()
