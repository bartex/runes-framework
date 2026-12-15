"""Fireworks RFT / RLVR reward evaluator entrypoint wrapping deterministic runes.verify()."""

from __future__ import annotations

from typing import Any

from bench.scenarios import RUNES_BENCH_SCENARIOS
from bench.verify_bridge import score_runes_diff

_SCENARIOS_BY_ID = {sc.id: sc for sc in RUNES_BENCH_SCENARIOS}


def evaluate_rollout(
    *,
    scenario_id: str | None = None,
    graph: dict[str, Any] | None = None,
    metrics: list[str] | None = None,
    records: list[dict[str, Any]] | None = None,
    completion: str,
) -> dict[str, Any]:
    """Return a Fireworks RFT-compatible reward dict with scalar `score` in [0.0, 1.0]."""
    if scenario_id is not None and scenario_id in _SCENARIOS_BY_ID:
        sc = _SCENARIOS_BY_ID[scenario_id]
        breakdown = score_runes_diff(
            graph=sc.graph,
            raw_output=completion,
            assertions=sc.assertions,
            metrics=sc.metrics,
            records=sc.records,
            max_expected_ops=sc.max_expected_ops,
        )
    elif graph is not None:
        breakdown = score_runes_diff(
            graph=graph,
            raw_output=completion,
            assertions=[],
            metrics=metrics,
            records=records,
        )
    else:
        return {"score": 0.0, "reason": "Missing scenario_id or graph"}

    return {
        "score": breakdown.total,
        "metrics": {
            "json_valid": float(breakdown.json_valid),
            "pure_json": float(breakdown.pure_json),
            "verify_ok": float(breakdown.verify_ok),
            "intent_score": breakdown.intent_score,
            "minimality_score": breakdown.minimality_score,
        },
        "reason": "; ".join(breakdown.errors) if breakdown.errors else "PASS",
    }
