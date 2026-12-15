"""Deterministic negative & positive tests for runes-model RLVR reward evaluator."""

from __future__ import annotations

import json
import sys
from pathlib import Path

MODEL_ROOT = Path(__file__).resolve().parents[1]
if str(MODEL_ROOT) not in sys.path:
    sys.path.insert(0, str(MODEL_ROOT))

from bench.scenarios import INDUSTRIAL_GRAPH, INDUSTRIAL_METRICS, INDUSTRIAL_RECORDS, RUNES_BENCH_SCENARIOS
from bench.verify_bridge import score_runes_diff


def run_tests() -> None:
    sc0 = RUNES_BENCH_SCENARIOS[0]

    # 1. Canvas overlap must be rejected by TS verify-cli.ts
    overlap_diff = {
        "summary": "Bad overlapping pressure chart",
        "ops": [
            {
                "op": "add_dashboard_block",
                "block": {
                    "id": "pressure_overlap",
                    "type": "timeseries",
                    "title": "Pressure Overlap",
                    "metricKey": "pressure",
                    "position": {"x": 0, "y": 0, "w": 6, "h": 4},
                    "config": {"unit": "bar"},
                },
            }
        ],
    }
    r_overlap = score_runes_diff(INDUSTRIAL_GRAPH, json.dumps(overlap_diff), sc0.assertions, metrics=INDUSTRIAL_METRICS, records=INDUSTRIAL_RECORDS)
    assert not r_overlap.verify_ok, "Expected canvas overlap to fail verify()"
    assert r_overlap.total < 0.30, f"Expected low reward on overlap, got {r_overlap.total}"

    # 2. Bad WCAG contrast must be rejected by TS verify-cli.ts
    bad_contrast_diff = {
        "summary": "Unreadable dark text on dark background",
        "ops": [{"op": "update_theme", "changes": {"background": "#101010", "text": "#181818"}}],
    }
    r_contrast = score_runes_diff(INDUSTRIAL_GRAPH, json.dumps(bad_contrast_diff), [], metrics=INDUSTRIAL_METRICS, records=INDUSTRIAL_RECORDS)
    assert not r_contrast.verify_ok, "Expected WCAG contrast violation to fail verify()"

    # 3. Hallucinated DOM targetRuneId must be rejected by TS verify-cli.ts
    bad_surface_diff = {
        "summary": "Hallucinated DOM element",
        "ops": [{"op": "update_surface", "targetRuneId": "block_does_not_exist", "changes": {"emphasis": "highlight"}}],
    }
    r_surface = score_runes_diff(INDUSTRIAL_GRAPH, json.dumps(bad_surface_diff), [], metrics=INDUSTRIAL_METRICS, records=INDUSTRIAL_RECORDS)
    assert not r_surface.verify_ok, "Expected unknown targetRuneId to fail verify()"

    # 4. Required field without default on entity with existing records must be rejected
    bad_backfill_diff = {
        "summary": "Required field without default on existing alarm records",
        "ops": [{"op": "add_field", "entityId": "alarm", "field": {"id": "shift", "label": "Shift", "type": "string", "required": True}}],
    }
    r_backfill = score_runes_diff(INDUSTRIAL_GRAPH, json.dumps(bad_backfill_diff), [], metrics=INDUSTRIAL_METRICS, records=INDUSTRIAL_RECORDS)
    assert not r_backfill.verify_ok, "Expected required field without default on existing records to fail verify()"

    # 5. Gold diff on scenario 0 must score 1.00
    r_gold = score_runes_diff(sc0.graph, json.dumps(sc0.gold_diff), sc0.assertions, metrics=sc0.metrics, records=sc0.records, max_expected_ops=sc0.max_expected_ops)
    assert r_gold.verify_ok and r_gold.total == 1.0, f"Expected gold score 1.0, got {r_gold}"

    print("ALL 5 RLVR REWARD EVALUATOR TESTS PASSED!")


if __name__ == "__main__":
    run_tests()
