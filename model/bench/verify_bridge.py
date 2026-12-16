"""Single-source-of-truth Python bridge to framework/scripts/verify-cli.ts + RLVR reward scorer."""

from __future__ import annotations

import json
import subprocess
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable

from bench.prompts import extract_json_object

REPO_ROOT = Path(__file__).resolve().parents[2]
FRAMEWORK_DIR = REPO_ROOT / "framework"
TSX_BIN = FRAMEWORK_DIR / "node_modules" / ".bin" / "tsx"
VERIFY_CLI = FRAMEWORK_DIR / "scripts" / "verify-cli.ts"


@dataclass
class VerifyBridgeResult:
    ok: bool
    verification: dict[str, Any] | None
    applied_graph: dict[str, Any] | None
    error: dict[str, Any] | None


def verify_and_apply(
    graph: dict[str, Any],
    diff: Any,
    metrics: list[str] | None = None,
    records: list[dict[str, Any]] | None = None,
) -> VerifyBridgeResult:
    """Invoke the exact TypeScript runes.verify() + apply() CLI via stdin/stdout."""
    payload: dict[str, Any] = {"graph": graph, "diff": diff}
    if metrics is not None:
        payload["metrics"] = metrics
    if records is not None:
        payload["records"] = records

    proc = subprocess.run(
        [str(TSX_BIN), str(VERIFY_CLI)],
        cwd=str(FRAMEWORK_DIR),
        input=json.dumps(payload),
        text=True,
        capture_output=True,
        check=False,
        timeout=30,
    )

    stdout = proc.stdout.strip()
    if not stdout:
        return VerifyBridgeResult(
            ok=False,
            verification=None,
            applied_graph=None,
            error={"code": "cli_empty", "message": proc.stderr.strip() or f"exit={proc.returncode}"},
        )

    data = json.loads(stdout)
    applied = data.get("applied")
    return VerifyBridgeResult(
        ok=bool(data.get("ok")),
        verification=data.get("verification"),
        applied_graph=applied.get("graph") if isinstance(applied, dict) else None,
        error=data.get("error"),
    )


def verify_and_apply_batch(items: list[dict[str, Any]]) -> list[VerifyBridgeResult]:
    """Batch-verify a list of {graph, diff, metrics?, records?} in a single verify-cli invocation."""
    if not items:
        return []
    proc = subprocess.run(
        [str(TSX_BIN), str(VERIFY_CLI)],
        cwd=str(FRAMEWORK_DIR),
        input=json.dumps(items),
        text=True,
        capture_output=True,
        check=False,
        timeout=60,
    )
    stdout = proc.stdout.strip()
    if not stdout:
        err = {"code": "cli_empty", "message": proc.stderr.strip() or f"exit={proc.returncode}"}
        return [VerifyBridgeResult(ok=False, verification=None, applied_graph=None, error=err) for _ in items]

    parsed = json.loads(stdout)
    if not isinstance(parsed, list):
        return [
            verify_and_apply(
                item["graph"],
                item["diff"],
                metrics=item.get("metrics"),
                records=item.get("records"),
            )
            for item in items
        ]

    results: list[VerifyBridgeResult] = []
    for data in parsed:
        applied = data.get("applied")
        results.append(
            VerifyBridgeResult(
                ok=bool(data.get("ok")),
                verification=data.get("verification"),
                applied_graph=applied.get("graph") if isinstance(applied, dict) else None,
                error=data.get("error"),
            )
        )
    return results


@dataclass
class RewardBreakdown:
    total: float
    json_valid: bool
    pure_json: bool
    verify_ok: bool
    intent_passed: int
    intent_total: int
    intent_score: float
    minimality_score: float
    errors: list[str] = field(default_factory=list)


AssertionFn = Callable[[dict[str, Any], dict[str, Any]], tuple[bool, str]]


def score_runes_diff(
    graph: dict[str, Any],
    raw_output: str,
    assertions: list[AssertionFn],
    metrics: list[str] | None = None,
    records: list[dict[str, Any]] | None = None,
    max_expected_ops: int | None = None,
) -> RewardBreakdown:
    """Deterministic RLVR/GRPO reward function R in [0.0, 1.0].

    Weights:
    - 0.25: valid AtomicGraphDiff JSON object (with summary + ops)
    - 0.35: exact TypeScript runes.verify() + apply() PASS (schema, canvas no-overlap,
            WCAG contrast, FK integrity, DOM surface target validation, guards)
    - 0.30: deterministic semantic intent assertions on the resulting applied graph
    - 0.10: output cleanliness (pure JSON without wrapper) + diff minimality
    """
    parsed, is_pure = extract_json_object(raw_output)
    if parsed is None:
        return RewardBreakdown(
            total=0.0,
            json_valid=False,
            pure_json=False,
            verify_ok=False,
            intent_passed=0,
            intent_total=len(assertions),
            intent_score=0.0,
            minimality_score=0.0,
            errors=["Output could not be parsed as a JSON object"],
        )

    bridge = verify_and_apply(graph, parsed, metrics=metrics, records=records)

    schema_passed = False
    if bridge.verification:
        for chk in bridge.verification.get("checks", []):
            if chk.get("name") == "schema" and chk.get("status") == "passed":
                schema_passed = True
                break

    json_score = 0.25 if schema_passed else 0.10
    verify_score = 0.35 if bridge.ok else 0.0

    errors: list[str] = []
    if not bridge.ok:
        if bridge.verification and bridge.verification.get("errors"):
            for err in bridge.verification["errors"]:
                errors.append(f"[{err.get('check')}/{err.get('code')}] {err.get('path')}: {err.get('message')}")
        elif bridge.error:
            errors.append(f"[{bridge.error.get('code')}] {bridge.error.get('message')}")

    intent_passed = 0
    intent_total = len(assertions)
    if bridge.ok and bridge.applied_graph is not None:
        for fn in assertions:
            passed, msg = fn(bridge.applied_graph, parsed)
            if passed:
                intent_passed += 1
            else:
                errors.append(f"[intent] {msg}")

    intent_ratio = (intent_passed / intent_total) if intent_total > 0 else (1.0 if bridge.ok else 0.0)
    intent_score = 0.30 * intent_ratio if bridge.ok else 0.0

    minimality_score = 0.0
    if bridge.ok:
        clean_bonus = 0.05 if is_pure else 0.02
        ops_count = len(parsed.get("ops", []))
        if max_expected_ops is None or ops_count <= max_expected_ops:
            size_bonus = 0.05
        else:
            excess = ops_count - max_expected_ops
            size_bonus = max(0.0, 0.05 - 0.015 * excess)
        minimality_score = clean_bonus + size_bonus

    total = round(json_score + verify_score + intent_score + minimality_score, 4)
    return RewardBreakdown(
        total=min(1.0, total),
        json_valid=schema_passed,
        pure_json=is_pure,
        verify_ok=bridge.ok,
        intent_passed=intent_passed,
        intent_total=intent_total,
        intent_score=round(intent_score, 4),
        minimality_score=round(minimality_score, 4),
        errors=errors,
    )
