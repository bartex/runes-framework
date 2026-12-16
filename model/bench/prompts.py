"""Shared system/user prompts and compact graph inspection matching framework/src/lib/runes/engine.ts."""

from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any

DASHBOARD_GRID_COLUMNS = 12
_SYSTEM_PROMPT_PATH = (
    Path(__file__).resolve().parents[2]
    / "framework"
    / "src"
    / "lib"
    / "compile"
    / "system-prompt.json"
)


def load_system_prompt() -> str:
    """Load the canonical system prompt shared byte-for-byte with framework/src/lib/compile/model-router.ts."""
    data = json.loads(_SYSTEM_PROMPT_PATH.read_text(encoding="utf-8"))
    prompt = data.get("systemPrompt")
    if not isinstance(prompt, str) or not prompt.strip():
        raise ValueError(f"Invalid systemPrompt in {_SYSTEM_PROMPT_PATH}")
    return prompt


SYSTEM_PROMPT: str = load_system_prompt()


def _format_scalar(value: Any) -> str:
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))


def _format_field(field: dict[str, Any]) -> str:
    ftype = field["type"]
    if ftype == "enum":
        enum_vals = "|".join(field.get("enumValues") or [])
        type_label = f"enum({enum_vals})"
    else:
        type_label = ftype
    req = "!" if field.get("required") else ""
    default_part = "" if "defaultValue" not in field else f"={_format_scalar(field['defaultValue'])}"
    return f"{field['id']}:{type_label}{req}{default_part}"


def _format_guard(guard: dict[str, Any]) -> str:
    gtype = guard["type"]
    if gtype == "require_non_empty":
        return f"require_non_empty({guard['field']})"
    if gtype == "forbid_when":
        return f"forbid_when(current.{guard['field']}={_format_scalar(guard['equals'])})"
    if gtype == "numeric_compare":
        return f"numeric_compare({guard['field']} {guard['operator']} {guard['value']})"
    return gtype


def _format_action(action: dict[str, Any]) -> str:
    target = ""
    if "targetField" in action and action["targetField"] is not None:
        target = f" {action['targetField']}={_format_scalar(action.get('targetValue'))}"
    guards = ", ".join(_format_guard(g) for g in action.get("guards", []))
    guard_part = f" | {guards}" if guards else ""
    return f"- {action['id']} {action['entityId']} {action['mutationType']}{target}{guard_part}"


def _format_config(config: dict[str, Any] | None) -> str:
    if not config:
        return ""
    parts = [f"{k}={json.dumps(v, ensure_ascii=False, separators=(',', ':'))}" for k, v in config.items()]
    return " {" + " ".join(parts) + "}"


def _render_canvas_map(graph: dict[str, Any]) -> list[str]:
    blocks = graph.get("dashboardBlocks", [])
    if not blocks:
        return ["canvas 12 cols, empty"]
    row_count = max(b["position"]["y"] + b["position"]["h"] for b in blocks)
    cells = [["." for _ in range(DASHBOARD_GRID_COLUMNS)] for _ in range(row_count)]
    for b in blocks:
        pos = b["position"]
        for r in range(pos["y"], pos["y"] + pos["h"]):
            for c in range(pos["x"], pos["x"] + pos["w"]):
                if 0 <= r < row_count and 0 <= c < DASHBOARD_GRID_COLUMNS:
                    cells[r][c] = "#"
    lines = [f"canvas 12 cols, next_free_y={row_count}"]
    range_start = 0
    for r in range(1, row_count + 1):
        changed = r == row_count or "".join(cells[r]) != "".join(cells[range_start])
        if not changed:
            continue
        range_end = r - 1
        label = f"y{range_start}" if range_start == range_end else f"y{range_start}-{range_end}"
        lines.append(f"  {label} {''.join(cells[range_start])}")
        range_start = r
    return lines


def _registered_rune_ids(graph: dict[str, Any]) -> list[str]:
    ids = ["shell_sidebar", "shell_header"]
    for item in graph.get("navigation", {}).get("items", []):
        ids.append(f"nav_{item['id']}")
    for block in graph.get("dashboardBlocks", []):
        ids.append(f"block_{block['id']}")
    for action in graph.get("actions", []):
        ids.append(f"action_{action['id']}")
    return ids


def _format_surface_value(value: Any) -> str:
    if isinstance(value, bool):
        return "true" if value else "false"
    return str(value)


def format_live_metric_line(
    metric_key: str,
    latest: float,
    asset_label: str,
    asset_count: int,
    unit: str | None = None,
    threshold: float | None = None,
    block_ids: list[str] | None = None,
) -> str:
    """Format one metrics_live line matching framework/src/lib/runes/live-metrics.ts byte-for-byte."""
    unit_part = "" if unit is None else f" {unit}"
    value_part = f"{latest:.1f}{unit_part}"
    head = f"latest={value_part} on {asset_label}"
    if threshold is not None:
        state = "BREACH" if latest > threshold else "ok"
        head += f" (threshold {threshold} -> {state})"
    shown = "not on the dashboard" if not block_ids else f"shown in {', '.join(block_ids)}"
    return f"- {metric_key}: {head}, {asset_count} assets, {shown}"


def format_live_metrics(metric_summaries: list[str] | None) -> str:
    """Format the full metrics_live block matching framework/src/lib/runes/live-metrics.ts."""
    if not metric_summaries:
        return "metrics_live: no telemetry"
    lines = [s if s.startswith("- ") else f"- {s}" for s in metric_summaries]
    return "\n".join(["metrics_live:", *lines])


def synthesize_live_metrics(
    graph: dict[str, Any],
    metrics: list[str] | None,
    *,
    asset_label: str = "Asset-01",
    asset_count: int = 3,
    overrides: dict[str, dict[str, Any]] | None = None,
) -> list[str]:
    """Synthesize runtime-exact metrics_live lines from graph bindings + metric keys."""
    if not metrics:
        return []
    override_map = overrides or {}
    sorted_keys = sorted(set(metrics))
    lines: list[str] = []
    for idx, metric_key in enumerate(sorted_keys):
        block_ids: list[str] = []
        unit: str | None = None
        threshold: float | int | None = None
        for block in graph.get("dashboardBlocks", []):
            if block.get("type") not in ("timeseries", "kpi"):
                continue
            if block.get("metricKey") != metric_key:
                continue
            block_ids.append(block["id"])
            cfg = block.get("config") or {}
            if unit is None and cfg.get("unit") is not None:
                unit = str(cfg["unit"])
            if block.get("type") == "timeseries" and threshold is None and cfg.get("threshold") is not None:
                threshold = cfg["threshold"]

        ov = override_map.get(metric_key, {})
        if "unit" in ov:
            unit = ov["unit"]
        if "threshold" in ov:
            threshold = ov["threshold"]
        if "latest" in ov:
            latest = float(ov["latest"])
        elif threshold is not None:
            latest = float(threshold) * (1.06 if idx == 0 else 0.88)
        else:
            latest = 42.0 + idx * 10.5
        if unit == "%" and latest > 100.0:
            latest = 100.0

        lines.append(
            format_live_metric_line(
                metric_key=metric_key,
                latest=latest,
                asset_label=str(ov.get("asset_label", asset_label)),
                asset_count=int(ov.get("asset_count", asset_count)),
                unit=unit,
                threshold=threshold,
                block_ids=block_ids,
            )
        )
    return lines


def inspect_graph(
    graph: dict[str, Any],
    metrics: list[str] | None = None,
    metric_summaries: list[str] | None = None,
    *,
    include_live_metrics: bool = True,
) -> str:
    """Compact deterministic graph snapshot matching framework/src/lib/runes/engine.ts."""
    lines: list[str] = []
    theme = graph["theme"]
    nav = graph["navigation"]

    lines.append(f'graph {graph["id"]} v{graph["version"]} "{graph["name"]}" domain={graph["domain"]}')
    lines.append("entities:")
    for e in graph.get("entities", []):
        fields = ", ".join(_format_field(f) for f in e.get("fields", []))
        lines.append(f'- {e["id"]} "{e["label"]}": {fields}')

    lines.append("relations:")
    for r in graph.get("relations", []):
        lines.append(f'- {r["id"]}: {r["fromEntity"]}.{r["fromField"]} -> {r["toEntity"]} {r["cardinality"]}')

    lines.append("actions:")
    for a in graph.get("actions", []):
        lines.append(_format_action(a))

    lines.append(f"dashboard grid={DASHBOARD_GRID_COLUMNS}:")
    for b in graph.get("dashboardBlocks", []):
        pos = b["position"]
        ep = "" if not b.get("entityId") else f" entity={b['entityId']}"
        mp = "" if not b.get("metricKey") else f" metric={b['metricKey']}"
        cp = _format_config(b.get("config"))
        lines.append(
            f'- {b["id"]} {b["type"]} "{b["title"]}"{ep}{mp} at {pos["x"]},{pos["y"]} {pos["w"]}x{pos["h"]}{cp}'
        )

    lines.extend(_render_canvas_map(graph))
    lines.append(
        f"theme: bg={theme['background']} surface={theme['surface']} surfaceAlt={theme['surfaceAlt']} "
        f"border={theme['border']} text={theme['text']} muted={theme['textMuted']} accent={theme['accent']} "
        f"danger={theme['danger']} warning={theme['warning']} success={theme['success']} "
        f"radius={theme['radius']} density={theme['density']}"
    )
    lines.append(
        f'navigation: brand="{nav["brandTitle"]}" sidebar={nav["sidebarPosition"]} '
        f'visible={str(nav["sidebarVisible"]).lower()}'
    )
    for item in nav.get("items", []):
        target = f"entity:{item.get('entityId', '?')}" if item["targetType"] == "entity" else "dashboard"
        badge = ""
        if item.get("badgeEntityId"):
            badge = f" badge={item['badgeEntityId']}"
            if item.get("badgeStatus"):
                badge += f":{item['badgeStatus']}"
        lines.append(f'- nav_{item["id"]} "{item["label"]}" icon={item["icon"]} -> {target}{badge}')

    lines.append(f"surfaces registered: {' '.join(_registered_rune_ids(graph))}")
    surfaces = graph.get("surfaces") or {}
    if not surfaces:
        lines.append("  overrides: none")
    else:
        parts = []
        for rune_id, style in surfaces.items():
            s_fields = " ".join(f"{k}={_format_surface_value(v)}" for k, v in style.items())
            parts.append(f"{rune_id}{{{s_fields}}}")
        lines.append("  overrides: " + " ".join(parts))

    if metrics:
        lines.append(f"metrics: {', '.join(metrics)}")
    if include_live_metrics:
        lines.append(format_live_metrics(metric_summaries))

    return "\n".join(lines)


def _format_dom_node(
    rune_id: str,
    kind: str,
    parent: str | None,
    rect: tuple[int, int, int, int],
    hidden: bool,
    label: str,
) -> str:
    """Format one LIVE DOM TREE line matching formatNode in framework/src/lib/ui/dom-inspector.ts."""
    parent_part = "" if parent is None else f"<{parent}"
    x, y, w, h = rect
    hidden_part = " (hidden)" if hidden else ""
    label_part = "" if not label else f' "{label}"'
    return f"- {rune_id} {kind}{parent_part} [{x},{y} {w}x{h}]{hidden_part}{label_part}"


def synthesize_dom_tree(graph: dict[str, Any]) -> str:
    """Synthesize a compact LIVE DOM TREE string matching framework/src/lib/ui/dom-inspector.ts."""
    nav = graph.get("navigation", {})
    surfaces = graph.get("surfaces") or {}
    nodes: list[str] = []

    def _is_hidden(rune_id: str) -> bool:
        return bool(surfaces.get(rune_id, {}).get("hidden"))

    header_label = surfaces.get("shell_header", {}).get("label") or nav.get("brandTitle", "Runes")
    nodes.append(
        _format_dom_node(
            rune_id="shell_header",
            kind="shell",
            parent=None,
            rect=(0, 0, 1440, 56),
            hidden=_is_hidden("shell_header"),
            label=header_label,
        )
    )

    sidebar_visible = nav.get("sidebarVisible", True) and not _is_hidden("shell_sidebar")
    sidebar_w = 56 if nav.get("sidebarPosition") == "collapsed" else 224
    sidebar_x = 1440 - sidebar_w if nav.get("sidebarPosition") == "right" else 0
    nodes.append(
        _format_dom_node(
            rune_id="shell_sidebar",
            kind="shell",
            parent=None,
            rect=(sidebar_x, 56, sidebar_w, 844),
            hidden=not sidebar_visible,
            label=nav.get("brandTitle", ""),
        )
    )

    for idx, item in enumerate(nav.get("items", [])):
        rid = f"nav_{item['id']}"
        lbl = surfaces.get(rid, {}).get("label") or item["label"]
        hidden = (not sidebar_visible) or _is_hidden(rid)
        nodes.append(
            _format_dom_node(
                rune_id=rid,
                kind="nav",
                parent="shell_sidebar",
                rect=(sidebar_x + 8, 72 + idx * 38, max(40, sidebar_w - 16), 34),
                hidden=hidden,
                label=lbl,
            )
        )

    canvas_x = 0 if nav.get("sidebarPosition") == "right" or not sidebar_visible else sidebar_w + 16
    canvas_w = 1440 - (0 if not sidebar_visible else sidebar_w + 32)
    col_w = max(60, canvas_w // DASHBOARD_GRID_COLUMNS)
    row_h = 72 if graph.get("theme", {}).get("density") == "compact" else 84

    actions_by_entity: dict[str, list[dict[str, Any]]] = {}
    for action in graph.get("actions", []):
        actions_by_entity.setdefault(action["entityId"], []).append(action)

    for block in graph.get("dashboardBlocks", []):
        rid = f"block_{block['id']}"
        pos = block["position"]
        bx = canvas_x + pos["x"] * col_w
        by = 76 + pos["y"] * row_h
        bw = pos["w"] * col_w - 12
        bh = pos["h"] * row_h - 12
        lbl = surfaces.get(rid, {}).get("label") or block["title"]
        block_hidden = _is_hidden(rid)
        nodes.append(
            _format_dom_node(
                rune_id=rid,
                kind="block",
                parent=None,
                rect=(bx, by, bw, bh),
                hidden=block_hidden,
                label=lbl,
            )
        )
        btype = block.get("type")
        entity_id = block.get("entityId")
        if btype in ("alarm_table", "entity_table") and entity_id:
            for a_idx, action in enumerate(actions_by_entity.get(entity_id, [])):
                arid = f"action_{action['id']}"
                albl = surfaces.get(arid, {}).get("label") or action["label"]
                ahidden = block_hidden or _is_hidden(arid)
                nodes.append(
                    _format_dom_node(
                        rune_id=arid,
                        kind="action",
                        parent=rid,
                        rect=(bx + 12 + a_idx * 96, by + 64, 88, 28),
                        hidden=ahidden,
                        label=albl,
                    )
                )

    header = f"LIVE DOM TREE ({len(nodes)} nodes, x,y,w,h in px):"
    return "\n".join([header, *nodes])


def format_user_prompt(
    graph: dict[str, Any],
    request: str,
    metrics: list[str] | None = None,
    active_context: dict[str, Any] | None = None,
    include_dom_tree: bool = True,
    metric_summaries: list[str] | None = None,
) -> str:
    """Build JSON user message matching framework/src/lib/compile/model-router.ts buildUserMessage."""
    ctx = active_context or {}
    payload: dict[str, Any] = {
        "graph": inspect_graph(graph, metrics, metric_summaries=metric_summaries),
        "active_context": {
            "selected_rune_id": ctx.get("selected_rune_id"),
            "selected_record_id": ctx.get("selected_record_id"),
            "selected_entity_id": ctx.get("selected_entity_id", ctx.get("selected_entity")),
            "active_view": ctx.get("active_view", "dashboard"),
        },
        "request": request,
    }
    if include_dom_tree:
        payload["live_dom_tree"] = synthesize_dom_tree(graph)
    return json.dumps(payload, indent=2, ensure_ascii=False)


_FENCE_RE = re.compile(r"```(?:json)?\s*(\{.*?\})\s*```", re.DOTALL)
_THINK_RE = re.compile(r"<think>.*?</think>", re.DOTALL)


def extract_json_object(raw_output: str) -> tuple[dict[str, Any] | None, bool]:
    """Extract JSON diff object from raw model text.

    Returns (parsed_dict_or_none, was_pure_json_without_wrapper).
    """
    cleaned = _THINK_RE.sub("", raw_output).strip()
    if not cleaned:
        return None, False

    try:
        parsed = json.loads(cleaned)
        if isinstance(parsed, dict):
            return parsed, (cleaned == raw_output.strip())
    except json.JSONDecodeError:
        pass

    match = _FENCE_RE.search(cleaned)
    if match:
        try:
            parsed = json.loads(match.group(1))
            if isinstance(parsed, dict):
                return parsed, False
        except json.JSONDecodeError:
            pass

    start = cleaned.find("{")
    end = cleaned.rfind("}")
    if start != -1 and end > start:
        try:
            parsed = json.loads(cleaned[start : end + 1])
            if isinstance(parsed, dict):
                return parsed, False
        except json.JSONDecodeError:
            return None, False

    return None, False
