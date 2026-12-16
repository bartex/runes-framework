"""Shared system/user prompts and compact graph inspection matching framework/src/lib/runes/engine.ts."""

from __future__ import annotations

import json
import re
from typing import Any

DASHBOARD_GRID_COLUMNS = 12

SYSTEM_PROMPT = """You are the Runes Atomic Graph Diff compiler.
Given a compact snapshot of a live Runes Application Graph (entities, relations, actions/guards, 12-column spatial dashboard canvas, theme tokens, navigation, registered DOM surfaces, and telemetry metrics) plus a user change request, output ONLY a single valid JSON object matching AtomicGraphDiff:
{
  "summary": "<concise description <= 280 chars>",
  "ops": [ ...1 to 50 operations... ]
}

Allowed ops (strict keys only, no extra properties):
1. {"op":"add_entity","entity":{"id","label","fields":[{"id","label","type":"string|number|boolean|enum|datetime|reference","required"?:bool,"defaultValue"?:scalar,"enumValues"?:string[]}]}}
2. {"op":"add_field","entityId","field":{...}} (if entity already has records and required=true, provide a non-empty defaultValue)
3. {"op":"add_relation","relation":{"id","fromEntity","fromField","toEntity","cardinality":"many_to_one|one_to_one","label"}}
4. {"op":"add_action","action":{"id","entityId","label","mutationType":"create|update|transition","targetField"?,"targetValue"?,"guards"?:[...]}}
5. {"op":"add_guard","actionId","guard":Guard}
   Allowed Guards:
   - {"type":"require_non_empty","field","errorMessage"}
   - {"type":"forbid_when","field","equals":scalar,"errorMessage"}
   - {"type":"numeric_compare","field","operator":"lt|lte|gt|gte|eq|neq","value":number,"errorMessage"}
6. {"op":"add_dashboard_block","block":{"id","type","title","position":{"x","y","w","h"}, ...}}
   Block types & strict config:
   - timeseries: entityId?, metricKey?, config:{unit?,threshold?,color?}
   - kpi: entityId?, metricKey?, config:{aggregate?:"count|latest|avg|sum",where?:{k:scalar},unit?,color?}
   - alarm_table: entityId?, config:{severityField?,statusField?}
   - entity_table: entityId?, config:{columns?:string[],sortBy?}
   - action_form: entityId?, config:{actionId,fields?:string[]}
7. {"op":"update_dashboard_block","blockId","changes":{"title"?,"entityId"?,"metricKey"?,"position"?,"config"?}}
8. {"op":"remove_dashboard_block","blockId"}
9. {"op":"update_theme","changes":{"background"?,"surface"?,"surfaceAlt"?,"border"?,"text"?,"textMuted"?,"accent"?,"danger"?,"warning"?,"success"?,"radius"?:"none|sm|md|lg","density"?:"compact|comfortable"}}
   All colors must be #RRGGBB hex and preserve WCAG AA contrast between background/surface and text.
10. {"op":"update_navigation","brandTitle"?,"sidebarVisible"?,"sidebarPosition"?:"left|right|collapsed","addItems"?:[{"id","label","icon","targetType":"dashboard|entity","entityId"?,"badgeEntityId"?,"badgeStatus"?}],"updateItems"?:[{"id","changes":{...}}],"removeItemIds"?:string[]}
11. {"op":"update_surface","targetRuneId","changes":{"label"?,"accent"?,"background"?,"hidden"?,"emphasis"?:"normal|highlight|muted"}}
    targetRuneId MUST be a registered runeId: shell_sidebar, shell_header, nav_<id>, block_<id>, or action_<id>.

Hard invariants enforced by runes.verify():
- All IDs match ^[a-z][a-z0-9_]{0,63}$ and must be unique.
- 12-column canvas: 0 <= x, w >= 1, x + w <= 12, 0 <= y, h >= 1, and ZERO overlapping blocks.
- Referential integrity: relations, actions, guards, navigation items, dashboard blocks, and update_surface targets must reference existing IDs (or IDs created by earlier ops in the same diff).
- When live_dom_tree is present it lists the rendered DOM rune nodes with screen geometry, which is the truth about what the user sees now.
- When the user describes data, metrics, or tables in plain language without naming exact IDs, inspect entities, relations, metrics, metrics_live, and live_dom_tree to pick the exact existing entityId, metricKey, fields, where filters, and targetRuneId.
- Output ONLY raw JSON. No markdown fences, no commentary."""


def _format_scalar(value: Any) -> str:
    return json.dumps(value)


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
    parts = [f"{k}={json.dumps(v)}" for k, v in config.items()]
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


def inspect_graph(
    graph: dict[str, Any],
    metrics: list[str] | None = None,
    metric_summaries: list[str] | None = None,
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
            s_fields = " ".join(f"{k}={v}" for k, v in style.items())
            parts.append(f"{rune_id}{{{s_fields}}}")
        lines.append("  overrides: " + " ".join(parts))

    if metrics:
        lines.append(f"metrics: {', '.join(metrics)}")
    if metric_summaries:
        lines.append("metrics_live:")
        for summary_line in metric_summaries:
            lines.append(f"- {summary_line}")

    return "\n".join(lines)


def synthesize_dom_tree(graph: dict[str, Any]) -> str:
    """Synthesize a compact LIVE DOM TREE string matching framework/src/lib/ui/dom-inspector.ts."""
    nav = graph.get("navigation", {})
    surfaces = graph.get("surfaces") or {}
    nodes: list[str] = []

    def _is_hidden(rune_id: str) -> bool:
        return bool(surfaces.get(rune_id, {}).get("hidden"))

    header_label = surfaces.get("shell_header", {}).get("label") or nav.get("brandTitle", "Runes")
    nodes.append(f'- shell_header shell [0,0 1440x56] "{header_label}"' + (" (hidden)" if _is_hidden("shell_header") else ""))

    sidebar_visible = nav.get("sidebarVisible", True) and not _is_hidden("shell_sidebar")
    sidebar_w = 56 if nav.get("sidebarPosition") == "collapsed" else 224
    sidebar_x = 1440 - sidebar_w if nav.get("sidebarPosition") == "right" else 0
    nodes.append(
        f'- shell_sidebar shell [{sidebar_x},56 {sidebar_w}x844] "{nav.get("brandTitle", "")}"'
        + ("" if sidebar_visible else " (hidden)")
    )

    for idx, item in enumerate(nav.get("items", [])):
        rid = f"nav_{item['id']}"
        lbl = surfaces.get(rid, {}).get("label") or item["label"]
        hidden = (not sidebar_visible) or _is_hidden(rid)
        nodes.append(
            f'- {rid} nav<shell_sidebar [{sidebar_x + 8},{72 + idx * 38} {max(40, sidebar_w - 16)}x34] "{lbl}"'
            + (" (hidden)" if hidden else "")
        )

    canvas_x = 0 if nav.get("sidebarPosition") == "right" or not sidebar_visible else sidebar_w + 16
    canvas_w = 1440 - (0 if not sidebar_visible else sidebar_w + 32)
    col_w = max(60, canvas_w // DASHBOARD_GRID_COLUMNS)
    row_h = 56 if graph.get("theme", {}).get("density") == "compact" else 68

    for block in graph.get("dashboardBlocks", []):
        rid = f"block_{block['id']}"
        pos = block["position"]
        bx = canvas_x + pos["x"] * col_w
        by = 76 + pos["y"] * row_h
        bw = pos["w"] * col_w - 12
        bh = pos["h"] * row_h - 12
        lbl = surfaces.get(rid, {}).get("label") or block["title"]
        nodes.append(
            f'- {rid} block [{bx},{by} {bw}x{bh}] "{lbl}"'
            + (" (hidden)" if _is_hidden(rid) else "")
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
