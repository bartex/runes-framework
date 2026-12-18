#!/usr/bin/env python3
"""Score GRPO rollouts locally with TypeScript runes.verify() and compute group advantages."""

from __future__ import annotations

import argparse
import json
import statistics
import sys
from collections import Counter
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

JSON_VALID_WEIGHT = 0.10
PURE_JSON_WEIGHT = 0.05
VERIFY_WEIGHT = 0.45
INTENT_WEIGHT = 0.35
PARSIMONY_WEIGHT = 0.05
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


def _new_entity_ids(parsed_diff: dict[str, Any] | None) -> set[str]:
    if not isinstance(parsed_diff, dict):
        return set()
    ids: set[str] = set()
    for op in parsed_diff.get("ops", []):
        if isinstance(op, dict) and op.get("op") == "add_entity":
            entity = op.get("entity")
            if isinstance(entity, dict) and isinstance(entity.get("id"), str):
                ids.add(entity["id"])
    return ids


def _added_block_ids(parsed_diff: dict[str, Any] | None) -> set[str]:
    if not isinstance(parsed_diff, dict):
        return set()
    ids: set[str] = set()
    for op in parsed_diff.get("ops", []):
        if isinstance(op, dict) and op.get("op") == "add_dashboard_block":
            block = op.get("block")
            if isinstance(block, dict) and isinstance(block.get("id"), str):
                ids.add(block["id"])
    return ids


def _block_matches(
    block: dict[str, Any],
    check: dict[str, Any],
    new_entity_ids: set[str],
) -> bool:
    block_type = check.get("block_type", check.get("type"))
    if block_type and block.get("type") != block_type:
        return False
    if "metricKey" in check and block.get("metricKey") != check["metricKey"]:
        return False
    if "entityId" in check and block.get("entityId") != check["entityId"]:
        return False
    if check.get("new_entity") and block.get("entityId") not in new_entity_ids:
        return False
    config = block.get("config") if isinstance(block.get("config"), dict) else {}
    if "aggregate" in check and config.get("aggregate") != check["aggregate"]:
        return False
    if "where" in check:
        block_where = config.get("where")
        if not isinstance(block_where, dict):
            return False
        for key, value in check["where"].items():
            if block_where.get(key) != value:
                return False
    position = block.get("position") if isinstance(block.get("position"), dict) else {}
    for key in ("x", "y", "w", "h"):
        if key in check and position.get(key) != check[key]:
            return False
    if "min_w" in check and position.get("w", 0) < check["min_w"]:
        return False
    if "max_w" in check and position.get("w", 0) > check["max_w"]:
        return False
    if "min_h" in check and position.get("h", 0) < check["min_h"]:
        return False
    if "max_h" in check and position.get("h", 0) > check["max_h"]:
        return False
    if "min_y" in check and position.get("y", 0) < check["min_y"]:
        return False
    return not ("max_y" in check and position.get("y", 0) > check["max_y"])


def _row_has_same_y_non_overlapping(
    blocks: list[dict[str, Any]], min_count: int
) -> bool:
    rows: dict[int, list[dict[str, Any]]] = {}
    for block in blocks:
        position = block.get("position")
        if not isinstance(position, dict):
            continue
        y = position.get("y")
        if isinstance(y, int):
            rows.setdefault(y, []).append(block)
    for row_blocks in rows.values():
        if len(row_blocks) < min_count:
            continue
        intervals = sorted(
            (block["position"]["x"], block["position"]["x"] + block["position"]["w"])
            for block in row_blocks
            if isinstance(block.get("position"), dict)
            and isinstance(block["position"].get("x"), int)
            and isinstance(block["position"].get("w"), int)
        )
        if len(intervals) < min_count:
            continue
        overlaps = any(
            intervals[index][1] > intervals[index + 1][0]
            for index in range(len(intervals) - 1)
        )
        if not overlaps:
            return True
    return False


def _relative_luminance(hex_color: str) -> float:
    color = hex_color.lstrip("#")
    if len(color) != 6:
        return 0.0
    channels: list[float] = []
    for index in (0, 2, 4):
        value = int(color[index : index + 2], 16) / 255.0
        if value <= 0.03928:
            channels.append(value / 12.92)
        else:
            channels.append(((value + 0.055) / 1.055) ** 2.4)
    return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2]


def _contrast_ratio(first: str, second: str) -> float:
    luminance_a = _relative_luminance(first)
    luminance_b = _relative_luminance(second)
    lighter = max(luminance_a, luminance_b)
    darker = min(luminance_a, luminance_b)
    return (lighter + 0.05) / (darker + 0.05)


def _theme_mode(theme: dict[str, Any]) -> str:
    background = theme.get("background")
    if not isinstance(background, str):
        return "unknown"
    return "dark" if _relative_luminance(background) < 0.5 else "light"


def _theme_check(theme: dict[str, Any], check: dict[str, Any]) -> tuple[bool, str]:
    if "mode" in check and _theme_mode(theme) != check["mode"]:
        return False, f"theme mode is {_theme_mode(theme)}, expected {check['mode']}"
    if "accent" in check and theme.get("accent") != check["accent"]:
        return (
            False,
            f"theme accent is {theme.get('accent')}, expected {check['accent']}",
        )
    if "density" in check and theme.get("density") != check["density"]:
        return (
            False,
            f"theme density is {theme.get('density')}, expected {check['density']}",
        )
    if "min_contrast" in check:
        text_color = theme.get("text")
        background = theme.get("background")
        if not isinstance(text_color, str) or not isinstance(background, str):
            return False, "theme text or background missing"
        ratio = _contrast_ratio(text_color, background)
        if ratio < float(check["min_contrast"]):
            return (
                False,
                f"theme contrast {ratio:.2f} below {check['min_contrast']}",
            )
    return True, ""


def _guard_matches(guard: dict[str, Any], check: dict[str, Any]) -> bool:
    if guard.get("type") != check.get("guard_type"):
        return False
    if "field" in check and guard.get("field") != check["field"]:
        return False
    if "operator" in check and guard.get("operator") != check["operator"]:
        return False
    if "value" in check and guard.get("value") != check["value"]:
        return False
    return not ("equals" in check and guard.get("equals") != check["equals"])


def evaluate_intent_check(
    check: dict[str, Any],
    applied_graph: dict[str, Any] | None,
    parsed_diff: dict[str, Any] | None,
) -> tuple[bool, str]:
    check_type = str(check.get("type", "unknown"))
    if not isinstance(applied_graph, dict):
        return False, f"{check_type}: applied graph missing"
    new_entity_ids = _new_entity_ids(parsed_diff)
    blocks = applied_graph.get("dashboardBlocks", [])
    if not isinstance(blocks, list):
        blocks = []

    if check_type == "has_block_matching":
        for block in blocks:
            if isinstance(block, dict) and _block_matches(block, check, new_entity_ids):
                return True, ""
        return False, f"no block matched {check}"

    if check_type == "no_block_matching":
        for block in blocks:
            if isinstance(block, dict) and _block_matches(block, check, new_entity_ids):
                return False, f"unexpected block matched {check}"
        return True, ""

    if check_type in ("blocks_same_row", "new_blocks_same_row"):
        selected = [block for block in blocks if isinstance(block, dict)]
        if check_type == "new_blocks_same_row":
            added_ids = _added_block_ids(parsed_diff)
            selected = [block for block in selected if block.get("id") in added_ids]
        block_types = check.get("block_types")
        if block_types:
            selected = [block for block in selected if block.get("type") in block_types]
        metric_keys = check.get("metric_keys")
        if metric_keys:
            selected = [
                block for block in selected if block.get("metricKey") in metric_keys
            ]
        min_count = int(check.get("min_count", 2))
        if _row_has_same_y_non_overlapping(selected, min_count):
            return True, ""
        return (
            False,
            f"no row with {min_count} matching non-overlapping blocks for {check}",
        )

    if check_type == "has_entity_with_relation":
        entities = applied_graph.get("entities", [])
        relations = applied_graph.get("relations", [])
        actions = applied_graph.get("actions", [])
        to_entity = check.get("to_entity")
        min_fields = int(check.get("min_fields", 0))
        for entity in entities if isinstance(entities, list) else []:
            if not isinstance(entity, dict):
                continue
            if check.get("new_entity") and entity.get("id") not in new_entity_ids:
                continue
            relation = next(
                (
                    item
                    for item in relations
                    if isinstance(item, dict)
                    and item.get("fromEntity") == entity.get("id")
                    and item.get("toEntity") == to_entity
                ),
                None,
            )
            if relation is None:
                continue
            fields = entity.get("fields", [])
            if not isinstance(fields, list) or len(fields) < min_fields:
                continue
            if check.get("require_reference_field", True):
                ref_field = next(
                    (
                        field
                        for field in fields
                        if isinstance(field, dict)
                        and field.get("id") == relation.get("fromField")
                        and field.get("type") == "reference"
                    ),
                    None,
                )
                if ref_field is None:
                    continue
            entity_actions = [
                action
                for action in actions
                if isinstance(action, dict)
                and action.get("entityId") == entity.get("id")
            ]
            if check.get("require_create_action") and not any(
                action.get("mutationType") == "create" for action in entity_actions
            ):
                continue
            if check.get("require_close_action") and not any(
                action.get("mutationType") == "transition" for action in entity_actions
            ):
                continue
            return True, ""
        return False, f"no entity with relation to {to_entity} matched {check}"

    if check_type in ("has_action_matching", "has_guard_type"):
        actions = applied_graph.get("actions", [])
        for action in actions if isinstance(actions, list) else []:
            if not isinstance(action, dict):
                continue
            if "action_id" in check and action.get("id") != check["action_id"]:
                continue
            if "entity_id" in check and action.get("entityId") != check["entity_id"]:
                continue
            if check.get("new_entity") and action.get("entityId") not in new_entity_ids:
                continue
            if check_type == "has_action_matching":
                if (
                    "mutation_type" in check
                    and action.get("mutationType") != check["mutation_type"]
                ):
                    continue
                if (
                    "target_field" in check
                    and action.get("targetField") != check["target_field"]
                ):
                    continue
                if (
                    "target_value" in check
                    and action.get("targetValue") != check["target_value"]
                ):
                    continue
                if "guard_type" in check:
                    guards = action.get("guards", [])
                    if not any(
                        isinstance(guard, dict) and _guard_matches(guard, check)
                        for guard in guards
                    ):
                        continue
                return True, ""
            guards = action.get("guards", [])
            for guard in guards if isinstance(guards, list) else []:
                if isinstance(guard, dict) and _guard_matches(guard, check):
                    return True, ""
        return False, f"no action or guard matched {check}"

    if check_type == "added_required_field_with_default":
        ops = parsed_diff.get("ops", []) if isinstance(parsed_diff, dict) else []
        entities = applied_graph.get("entities", [])
        for op in ops if isinstance(ops, list) else []:
            if not isinstance(op, dict) or op.get("op") != "add_field":
                continue
            if op.get("entityId") != check.get("entity_id"):
                continue
            field = op.get("field")
            if not isinstance(field, dict):
                continue
            if not field.get("required"):
                continue
            if "field_id" in check and field.get("id") != check["field_id"]:
                continue
            if "field_type" in check and field.get("type") != check["field_type"]:
                continue
            default = field.get("defaultValue")
            if default is None:
                continue
            if isinstance(default, str) and not default.strip():
                continue
            entity = next(
                (
                    item
                    for item in entities
                    if isinstance(item, dict)
                    and item.get("id") == check.get("entity_id")
                ),
                None,
            )
            if entity is None:
                continue
            if not any(
                isinstance(item, dict) and item.get("id") == field.get("id")
                for item in entity.get("fields", [])
            ):
                continue
            return True, ""
        return False, f"no added required field with default matched {check}"

    if check_type == "nav_item_label":
        navigation = applied_graph.get("navigation")
        items = navigation.get("items", []) if isinstance(navigation, dict) else []
        for item in items if isinstance(items, list) else []:
            if not isinstance(item, dict) or item.get("label") != check.get("label"):
                continue
            if "icon" in check and item.get("icon") != check["icon"]:
                continue
            if check.get("badge_required") and not (
                item.get("badgeEntityId") and item.get("badgeStatus")
            ):
                continue
            return True, ""
        return False, f"no nav item with label {check.get('label')!r} matched {check}"

    if check_type == "surface_check":
        target = check.get("target_rune_id", check.get("target"))
        surfaces = applied_graph.get("surfaces")
        style = surfaces.get(target) if isinstance(surfaces, dict) else None
        if not isinstance(style, dict):
            return False, f"surface {target!r} not found"
        for key, value in check.get("changes", {}).items():
            if style.get(key) != value:
                return (
                    False,
                    f"surface {target!r} {key} is {style.get(key)!r}, expected {value!r}",
                )
        return True, ""

    if check_type in ("theme_dark_or_light", "theme_matches"):
        theme = applied_graph.get("theme")
        if not isinstance(theme, dict):
            return False, "theme missing"
        return _theme_check(theme, check)

    if check_type == "sidebar_position":
        navigation = applied_graph.get("navigation")
        if not isinstance(navigation, dict):
            return False, "navigation missing"
        if navigation.get("sidebarPosition") != check.get("value"):
            return (
                False,
                f"sidebarPosition is {navigation.get('sidebarPosition')!r}, expected {check.get('value')!r}",
            )
        if (
            "sidebar_visible" in check
            and navigation.get("sidebarVisible") != check["sidebar_visible"]
        ):
            return False, "sidebarVisible mismatch"
        return True, ""

    return False, f"unknown intent check type {check_type}"


def score_components(
    parsed: dict[str, Any] | None,
    is_pure: bool,
    verify_result: VerifyBridgeResult | None,
    max_expected_ops: int | None,
    intent_checks: list[dict[str, Any]] | None = None,
    applied_graph: dict[str, Any] | None = None,
) -> dict[str, Any]:
    checks = intent_checks or []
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
            "intent_passed": 0,
            "intent_total": len(checks),
            "intent_ratio": 0.0,
            "intent_ok": False,
            "intent_errors": ["output_not_json"],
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

    if ops_count == 0 or not summary_text.strip():
        parsimony_ratio = 0.0
    elif max_expected_ops is None or ops_count <= max_expected_ops:
        parsimony_ratio = 1.0
    else:
        excess = ops_count - max_expected_ops
        parsimony_ratio = max(0.0, 1.0 - excess / max(max_expected_ops, 1))
    parsimony_ok = non_empty and (
        max_expected_ops is None or ops_count <= max_expected_ops
    )

    graph_for_checks = applied_graph
    if graph_for_checks is None and verify_result is not None:
        graph_for_checks = getattr(verify_result, "applied_graph", None)
    intent_passed = 0
    intent_errors: list[str] = []
    intent_total = len(checks)
    if verify_ok and graph_for_checks is not None:
        for check in checks:
            passed, message = evaluate_intent_check(check, graph_for_checks, parsed)
            if passed:
                intent_passed += 1
            else:
                intent_errors.append(f"[intent] {message}")
    if intent_total == 0:
        intent_ratio = 1.0 if verify_ok else 0.0
    else:
        intent_ratio = intent_passed / intent_total
    intent_ok = verify_ok and intent_passed == intent_total

    json_component = JSON_VALID_WEIGHT if json_valid else 0.0
    pure_component = PURE_JSON_WEIGHT if pure_json else 0.0
    verify_component = VERIFY_WEIGHT if verify_ok else 0.0
    intent_component = INTENT_WEIGHT * intent_ratio if verify_ok else 0.0
    parsimony_component = PARSIMONY_WEIGHT * parsimony_ratio if verify_ok else 0.0
    reward = round(
        min(
            1.0,
            json_component
            + pure_component
            + verify_component
            + intent_component
            + parsimony_component,
        ),
        4,
    )

    errors = verify_errors(verify_result)
    if not non_empty:
        errors.append("empty_diff")
    if not parsimony_ok and ops_count > 0 and max_expected_ops is not None:
        errors.append(f"ops_exceed_max:{ops_count}>{max_expected_ops}")
    errors.extend(intent_errors)

    return {
        "reward": reward,
        "json_valid": json_valid,
        "pure_json": pure_json,
        "verify_ok": verify_ok,
        "non_empty": non_empty,
        "ops_count": ops_count,
        "parsimony_ok": parsimony_ok,
        "parsimony_ratio": round(parsimony_ratio, 4),
        "intent_passed": intent_passed,
        "intent_total": intent_total,
        "intent_ratio": round(intent_ratio, 4),
        "intent_ok": intent_ok,
        "intent_errors": intent_errors,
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
        verify_result = verify_results.get(index)
        applied_graph = (
            verify_result.applied_graph if verify_result is not None else None
        )
        components = score_components(
            item["parsed"],
            item["is_pure"],
            verify_result,
            prompt.get("max_expected_ops"),
            intent_checks=prompt.get("intent_checks"),
            applied_graph=applied_graph,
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


def _tier_breakdown(
    scored: list[dict[str, Any]],
    kept: list[dict[str, Any]],
    min_std: float,
) -> dict[str, dict[str, Any]]:
    rows_by_tier: dict[str, list[dict[str, Any]]] = {}
    for row in scored:
        tier = str(row.get("tier", "unknown"))
        rows_by_tier.setdefault(tier, []).append(row)
    kept_by_tier: Counter[str] = Counter()
    for row in kept:
        kept_by_tier[str(row.get("tier", "unknown"))] += 1
    breakdown: dict[str, dict[str, Any]] = {}
    for tier, rows in sorted(rows_by_tier.items()):
        groups: dict[str, list[float]] = {}
        for row in rows:
            groups.setdefault(str(row.get("id")), []).append(
                float(row.get("reward", 0.0))
            )
        with_variance = 0
        for rewards in groups.values():
            std_reward = statistics.pstdev(rewards) if len(rewards) > 1 else 0.0
            if len(rewards) >= 2 and std_reward >= min_std:
                with_variance += 1
        rewards_all = [float(row.get("reward", 0.0)) for row in rows]
        intent_values = [float(row.get("intent_ratio", 0.0)) for row in rows]
        breakdown[tier] = {
            "groups_total": len(groups),
            "groups_with_variance": with_variance,
            "groups_zero_variance": len(groups) - with_variance,
            "kept_rollouts": kept_by_tier[tier],
            "mean_reward": round(statistics.fmean(rewards_all), 4)
            if rewards_all
            else 0.0,
            "mean_intent_rate": round(statistics.fmean(intent_values), 4)
            if intent_values
            else 0.0,
            "verify_pass_rate": round(
                sum(bool(row.get("verify_ok")) for row in rows) / len(rows), 4
            )
            if rows
            else 0.0,
        }
    return breakdown


def build_stats(
    scored: list[dict[str, Any]],
    kept: list[dict[str, Any]],
    advantage_stats: dict[str, Any],
) -> dict[str, Any]:
    total = len(scored)
    rewards = [row["reward"] for row in scored]
    kept_rewards = [row["reward"] for row in kept]
    intent_values = [float(row.get("intent_ratio", 0.0)) for row in scored]
    verify_pass_rate = (
        round(sum(row["verify_ok"] for row in scored) / total, 4) if total else 0.0
    )
    error_counter: Counter[str] = Counter()
    for row in scored:
        for error in row.get("errors", []):
            error_counter[str(error)] += 1
    top_errors = [
        {"error": error, "count": count}
        for error, count in sorted(
            error_counter.items(), key=lambda item: (-item[1], item[0])
        )[:10]
    ]
    min_std = float(advantage_stats.get("min_std", 1e-6))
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
        "mean_intent_rate": round(statistics.fmean(intent_values), 4)
        if intent_values
        else 0.0,
        "mean_reward": round(statistics.fmean(rewards), 4) if rewards else 0.0,
        "mean_reward_kept": round(statistics.fmean(kept_rewards), 4)
        if kept_rewards
        else 0.0,
        "mean_advantage": round(statistics.fmean([row["advantage"] for row in kept]), 6)
        if kept
        else 0.0,
        "by_tier": _tier_breakdown(scored, kept, min_std),
        "top_errors": top_errors,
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
