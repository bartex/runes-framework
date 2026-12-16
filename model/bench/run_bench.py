"""runes-bench CLI runner: evaluates any OpenAI-compatible model (Fireworks or Self-Hosted) or gold diffs."""

from __future__ import annotations

import argparse
import json
import os
import statistics
import sys
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

MODEL_ROOT = Path(__file__).resolve().parents[1]
if str(MODEL_ROOT) not in sys.path:
    sys.path.insert(0, str(MODEL_ROOT))

from bench.prompts import SYSTEM_PROMPT, format_user_prompt
from bench.scenarios import RUNES_BENCH_SCENARIOS, BenchScenario
from bench.verify_bridge import score_runes_diff


def _is_fireworks_url(base_url: str) -> bool:
    from urllib.parse import urlparse

    parsed = urlparse(base_url)
    host = (parsed.hostname or "").lower().rstrip(".")
    return parsed.scheme == "https" and (host == "fireworks.ai" or host.endswith(".fireworks.ai"))


def _load_framework_env_key(allow_fireworks_key: bool = True) -> str:
    allowed = ("FIREWORKS_API_KEY", "RUNES_MODEL_API_KEY") if allow_fireworks_key else ("RUNES_MODEL_API_KEY",)
    for env_file in (
        MODEL_ROOT.parent / ".env",
        MODEL_ROOT.parent / "framework" / ".env.local",
        MODEL_ROOT.parent / "framework" / ".env",
    ):
        if not env_file.exists():
            continue
        for line in env_file.read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            k, v = line.split("=", 1)
            if k.strip() in allowed:
                val = v.strip().strip('"').strip("'")
                if val:
                    return val
    return ""


def _call_model(
    base_url: str,
    api_key: str,
    model: str,
    user_prompt: str,
    temperature: float,
    max_tokens: int,
) -> tuple[str, float, int, int]:
    import urllib.error
    import urllib.request

    url = base_url.rstrip("/") + "/chat/completions"
    body: dict[str, Any] = {
        "model": model,
        "temperature": temperature,
        "max_tokens": max_tokens,
        "messages": [
            {"role": "system", "content": SYSTEM_PROMPT},
            {"role": "user", "content": user_prompt},
        ],
    }
    if "muse-glimmer" in model.lower():
        body["reasoning_effort"] = "low"

    headers = {
        "Content-Type": "application/json",
        "User-Agent": "runes-bench/0.1",
    }
    if api_key:
        headers["Authorization"] = f"Bearer {api_key}"

    req = urllib.request.Request(
        url,
        data=json.dumps(body).encode("utf-8"),
        headers=headers,
        method="POST",
    )

    t0 = time.perf_counter()
    try:
        with urllib.request.urlopen(req, timeout=60) as resp:
            raw_resp = resp.read().decode("utf-8")
    except urllib.error.HTTPError as exc:
        err_body = exc.read().decode("utf-8", errors="replace")[:400]
        raise RuntimeError(f"HTTP {exc.code} from {url}: {err_body}") from exc
    elapsed_ms = (time.perf_counter() - t0) * 1000.0

    data = json.loads(raw_resp)
    choice = (data.get("choices") or [{}])[0]
    message = choice.get("message") or {}
    content = message.get("content") or ""
    usage = data.get("usage") or {}
    prompt_tokens = int(usage.get("prompt_tokens") or 0)
    completion_tokens = int(usage.get("completion_tokens") or 0)
    return content, elapsed_ms, prompt_tokens, completion_tokens


def evaluate_scenario(
    scenario: BenchScenario,
    *,
    gold_only: bool,
    base_url: str,
    api_key: str,
    model: str,
    temperature: float,
    max_tokens: int,
) -> dict[str, Any]:
    user_prompt = format_user_prompt(
        scenario.graph,
        scenario.request,
        metrics=scenario.metrics,
        active_context=scenario.active_context,
        metric_summaries=scenario.metric_summaries or None,
    )

    if gold_only:
        raw_output = json.dumps(scenario.gold_diff, separators=(",", ":"))
        latency_ms = 0.0
        prompt_tokens = 0
        completion_tokens = 0
    else:
        raw_output, latency_ms, prompt_tokens, completion_tokens = _call_model(
            base_url=base_url,
            api_key=api_key,
            model=model,
            user_prompt=user_prompt,
            temperature=temperature,
            max_tokens=max_tokens,
        )

    reward = score_runes_diff(
        graph=scenario.graph,
        raw_output=raw_output,
        assertions=scenario.assertions,
        metrics=scenario.metrics,
        records=scenario.records,
        max_expected_ops=scenario.max_expected_ops,
    )

    tok_per_sec = (completion_tokens / (latency_ms / 1000.0)) if latency_ms > 0 and completion_tokens > 0 else 0.0
    return {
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
        "intent_all_passed": reward.verify_ok and reward.intent_passed == reward.intent_total,
        "latency_ms": round(latency_ms, 1),
        "prompt_tokens": prompt_tokens,
        "completion_tokens": completion_tokens,
        "tokens_per_sec": round(tok_per_sec, 1),
        "errors": reward.errors,
        "raw_output": raw_output,
    }


def summarize(rows: list[dict[str, Any]], label: str, model: str) -> dict[str, Any]:
    n = len(rows)
    latencies = [r["latency_ms"] for r in rows if r["latency_ms"] > 0]
    tps_vals = [r["tokens_per_sec"] for r in rows if r["tokens_per_sec"] > 0]
    comp_tokens = [r["completion_tokens"] for r in rows if r["completion_tokens"] > 0]

    by_tier: dict[str, dict[str, Any]] = {}
    for tier in sorted({r["tier"] for r in rows}):
        t_rows = [r for r in rows if r["tier"] == tier]
        by_tier[tier] = {
            "count": len(t_rows),
            "verify_pass_rate": round(sum(r["verify_ok"] for r in t_rows) / len(t_rows), 4),
            "intent_pass_rate": round(sum(r["intent_all_passed"] for r in t_rows) / len(t_rows), 4),
            "mean_reward": round(statistics.mean(r["reward"] for r in t_rows), 4),
        }

    p50 = round(statistics.median(latencies), 1) if latencies else 0.0
    p95 = round(sorted(latencies)[int(0.95 * (len(latencies) - 1))], 1) if latencies else 0.0

    return {
        "label": label,
        "model": model,
        "timestamp_utc": datetime.now(timezone.utc).isoformat(),
        "total_scenarios": n,
        "json_valid_rate": round(sum(r["json_valid"] for r in rows) / n, 4),
        "verify_pass_rate": round(sum(r["verify_ok"] for r in rows) / n, 4),
        "intent_pass_rate": round(sum(r["intent_all_passed"] for r in rows) / n, 4),
        "mean_reward": round(statistics.mean(r["reward"] for r in rows), 4),
        "p50_latency_ms": p50,
        "p95_latency_ms": p95,
        "mean_tokens_per_sec": round(statistics.mean(tps_vals), 1) if tps_vals else 0.0,
        "avg_completion_tokens": round(statistics.mean(comp_tokens), 1) if comp_tokens else 0.0,
        "by_tier": by_tier,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="Run runes-bench against a model or verify gold diffs")
    parser.add_argument("--gold-check", action="store_true", help="Verify all scenario gold_diffs against TS verify-cli.ts")
    parser.add_argument("--model", default=os.environ.get("RUNES_BASE_MODEL", "accounts/fireworks/models/muse-glimmer-30b"))
    parser.add_argument("--label", default="run")
    parser.add_argument("--base-url", default=os.environ.get("RUNES_MODEL_BASE_URL", "https://api.fireworks.ai/inference/v1"))
    parser.add_argument("--api-key", default="")
    parser.add_argument("--temperature", type=float, default=0.0)
    parser.add_argument("--max-tokens", type=int, default=2048)
    parser.add_argument("--limit", type=int, default=0, help="Optional max scenarios to run (0 = all)")
    parser.add_argument("--save", action="store_true", help="Save full JSON evidence to bench/results/")
    args = parser.parse_args()

    is_fireworks = _is_fireworks_url(args.base_url)
    if not args.api_key:
        if is_fireworks:
            args.api_key = (
                os.environ.get("FIREWORKS_API_KEY")
                or os.environ.get("RUNES_MODEL_API_KEY")
                or _load_framework_env_key(allow_fireworks_key=True)
            )
        else:
            args.api_key = os.environ.get("RUNES_MODEL_API_KEY") or _load_framework_env_key(allow_fireworks_key=False)

    if not args.gold_check and not args.api_key and is_fireworks:
        print("Error: set FIREWORKS_API_KEY (or --api-key), or use a self-hosted --base-url, or pass --gold-check", file=sys.stderr)
        return 2

    scenarios = RUNES_BENCH_SCENARIOS[: args.limit] if args.limit > 0 else RUNES_BENCH_SCENARIOS
    rows: list[dict[str, Any]] = []

    for idx, sc in enumerate(scenarios, start=1):
        res = evaluate_scenario(
            sc,
            gold_only=args.gold_check,
            base_url=args.base_url,
            api_key=args.api_key,
            model="gold_reference" if args.gold_check else args.model,
            temperature=args.temperature,
            max_tokens=args.max_tokens,
        )
        rows.append(res)
        status = "PASS" if res["intent_all_passed"] else ("VERIFY_ONLY" if res["verify_ok"] else "FAIL")
        print(
            f"[{idx:02d}/{len(scenarios):02d}] {sc.id:32s} {sc.tier} {status:11s} "
            f"R={res['reward']:.2f} {res['latency_ms']:6.1f}ms"
        )
        if res["errors"]:
            for err in res["errors"][:3]:
                print(f"    -> {err}")

    summary = summarize(rows, label="gold_check" if args.gold_check else args.label, model="gold" if args.gold_check else args.model)
    print("\n=== SUMMARY ===")
    print(json.dumps(summary, indent=2))

    if args.save:
        out_dir = MODEL_ROOT / "bench" / "results"
        out_dir.mkdir(parents=True, exist_ok=True)
        ts = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
        out_path = out_dir / f"{ts}_{summary['label']}.json"
        out_path.write_text(json.dumps({"summary": summary, "results": rows}, indent=2), encoding="utf-8")
        print(f"Saved evidence -> {out_path}")

    return 0 if (not args.gold_check or summary["mean_reward"] == 1.0) else 1


if __name__ == "__main__":
    raise SystemExit(main())
