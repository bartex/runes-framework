"""Synthetic multi-domain SFT & RLVR dataset builder for System-1 Qwen3-4B.

Verified 100% through framework/scripts/verify-cli.ts.
Strictly disjoint from runes-bench domains/IDs (uses 6 separate training domains:
energy_grid, biotech_lab, cold_chain, fin_payments, robotics_cell, maritime_port)
and covers BOTH Light and Dark themes, Light<->Dark theme switching (WCAG AA),
spatial 12-col canvas swap/reflow, DOM surface mutations, side nav mutations,
safe required backfills, numeric/forbid/require guards, and full-stack modules.
"""

from __future__ import annotations

import argparse
import copy
import json
import random
import sys
from pathlib import Path
from typing import Any

MODEL_ROOT = Path(__file__).resolve().parents[1]
if str(MODEL_ROOT) not in sys.path:
    sys.path.insert(0, str(MODEL_ROOT))

from bench.prompts import SYSTEM_PROMPT, format_user_prompt
from bench.verify_bridge import verify_and_apply

LIGHT_THEME = {
    "background": "#f2f2f3",
    "surface": "#ffffff",
    "surfaceAlt": "#f7f7f8",
    "border": "#e3e3e7",
    "text": "#0b0b0d",
    "textMuted": "#5d5d66",
    "accent": "#2552d0",
    "danger": "#c0262d",
    "warning": "#9a5800",
    "success": "#18794a",
    "radius": "md",
    "density": "comfortable",
}

DARK_THEME = {
    "background": "#0b0f14",
    "surface": "#121821",
    "surfaceAlt": "#182230",
    "border": "#253041",
    "text": "#e8eef7",
    "textMuted": "#9aa8bd",
    "accent": "#38bdf8",
    "danger": "#f87171",
    "warning": "#fbbf24",
    "success": "#4ade80",
    "radius": "md",
    "density": "comfortable",
}

TRAIN_DOMAINS: list[dict[str, Any]] = [
    {
        "id": "energy_grid",
        "name": "Microgrid Ops",
        "asset": ("substation", "Substation", "feeder_id", ["north", "south", "east"]),
        "event": ("fault", "Grid Fault"),
        "metrics": ["voltage_kv", "frequency_hz", "load_mw"],
        "units": {"voltage_kv": "kV", "frequency_hz": "Hz", "load_mw": "MW"},
        "thresholds": {"voltage_kv": 240, "frequency_hz": 50.5, "load_mw": 85},
        "module": ("dispatch_ticket", "Dispatch Ticket", "crew_note", "close_dispatch", "dispatches"),
    },
    {
        "id": "biotech_lab",
        "name": "Bioreactor Lab",
        "asset": ("bioreactor", "Bioreactor", "bay", ["bay_a", "bay_b"]),
        "event": ("deviation", "Batch Deviation"),
        "metrics": ["ph_level", "dissolved_o2", "agitator_rpm"],
        "units": {"ph_level": "pH", "dissolved_o2": "%", "agitator_rpm": "RPM"},
        "thresholds": {"ph_level": 7.6, "dissolved_o2": 30, "agitator_rpm": 450},
        "module": ("capa_record", "CAPA Record", "root_cause", "close_capa", "capas"),
    },
    {
        "id": "cold_chain",
        "name": "Cold Chain Ops",
        "asset": ("reefer", "Reefer Unit", "corridor", ["eu_west", "eu_north"]),
        "event": ("excursion", "Temp Excursion"),
        "metrics": ["cargo_temp", "humidity_pct", "compressor_kw"],
        "units": {"cargo_temp": "°C", "humidity_pct": "%", "compressor_kw": "kW"},
        "thresholds": {"cargo_temp": -15, "humidity_pct": 80, "compressor_kw": 12},
        "module": ("spoilage_claim", "Spoilage Claim", "inspector_notes", "approve_spoilage", "spoilage"),
    },
    {
        "id": "fin_payments",
        "name": "Payments Risk",
        "asset": ("gateway", "Payment Gateway", "region", ["us", "eu", "apac"]),
        "event": ("flag", "Risk Flag"),
        "metrics": ["auth_rate", "fraud_bps", "tps"],
        "units": {"auth_rate": "%", "fraud_bps": "bps", "tps": "tx/s"},
        "thresholds": {"auth_rate": 98, "fraud_bps": 25, "tps": 4000},
        "module": ("dispute_case", "Dispute Case", "resolution_summary", "resolve_dispute", "disputes"),
    },
    {
        "id": "robotics_cell",
        "name": "Robotics Cell",
        "asset": ("robot", "Robot Arm", "line", ["line_1", "line_2"]),
        "event": ("estop", "Safety E-Stop"),
        "metrics": ["torque_nm", "cycle_ms", "servo_temp"],
        "units": {"torque_nm": "Nm", "cycle_ms": "ms", "servo_temp": "°C"},
        "thresholds": {"torque_nm": 120, "cycle_ms": 950, "servo_temp": 75},
        "module": ("maint_order", "Maintenance Order", "verification_note", "close_maint", "maintenance"),
    },
    {
        "id": "maritime_port",
        "name": "Port Crane Ops",
        "asset": ("crane", "Gantry Crane", "berth", ["berth_1", "berth_2"]),
        "event": ("warning_event", "Crane Warning"),
        "metrics": ["wind_gust", "hoist_tons", "hyd_pressure"],
        "units": {"wind_gust": "kt", "hoist_tons": "t", "hyd_pressure": "bar"},
        "thresholds": {"wind_gust": 38, "hoist_tons": 45, "hyd_pressure": 280},
        "module": ("safety_permit", "Safety Permit", "signoff_reason", "approve_permit", "permits"),
    },
]

LIGHT_ACCENTS = [
    ("#a64b07", "industrial amber"),
    ("#0f766e", "deep teal"),
    ("#1d4ed8", "cobalt blue"),
    ("#b91c1c", "signal crimson"),
]

DARK_ACCENTS = [
    ("#f59e0b", "amber"),
    ("#10b981", "emerald"),
    ("#a855f7", "violet"),
    ("#06b6d4", "cyan"),
]


def _make_base_graph(dom: dict[str, Any], theme_mode: str) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    asset_id, asset_label, zone_field, zones = dom["asset"]
    ev_id, ev_label = dom["event"]
    m0, m1, _m2 = dom["metrics"]
    units = dom["units"]
    thresholds = dom["thresholds"]

    graph = {
        "id": f"{dom['id']}_app",
        "version": 1,
        "name": dom["name"],
        "domain": dom["id"],
        "entities": [
            {
                "id": asset_id,
                "label": asset_label,
                "fields": [
                    {"id": "name", "label": "Name", "type": "string", "required": True},
                    {"id": zone_field, "label": "Zone", "type": "enum", "required": True, "enumValues": zones},
                    {"id": "status", "label": "Status", "type": "enum", "required": True, "defaultValue": "active", "enumValues": ["active", "degraded", "offline"]},
                    {"id": "capacity_pct", "label": "Capacity %", "type": "number", "defaultValue": 75},
                ],
            },
            {
                "id": ev_id,
                "label": ev_label,
                "fields": [
                    {"id": "title", "label": "Title", "type": "string", "required": True},
                    {"id": f"{asset_id}_id", "label": asset_label, "type": "reference", "required": True},
                    {"id": "status", "label": "Status", "type": "enum", "required": True, "defaultValue": "open", "enumValues": ["open", "acked", "closed"]},
                    {"id": "note", "label": "Note", "type": "string"},
                ],
            },
        ],
        "relations": [
            {
                "id": f"{ev_id}_{asset_id}",
                "fromEntity": ev_id,
                "fromField": f"{asset_id}_id",
                "toEntity": asset_id,
                "cardinality": "many_to_one",
                "label": "linked to",
            }
        ],
        "actions": [
            {
                "id": f"close_{ev_id}",
                "entityId": ev_id,
                "label": f"Close {ev_label}",
                "mutationType": "transition",
                "targetField": "status",
                "targetValue": "closed",
                "guards": [
                    {"type": "forbid_when", "field": "status", "equals": "closed", "errorMessage": "Already closed"},
                ],
            }
        ],
        "dashboardBlocks": [
            {"id": f"{m0}_chart", "type": "timeseries", "title": m0.replace("_", " ").title(), "metricKey": m0, "position": {"x": 0, "y": 0, "w": 6, "h": 4}, "config": {"unit": units[m0], "threshold": thresholds[m0]}},
            {"id": f"{m1}_chart", "type": "timeseries", "title": m1.replace("_", " ").title(), "metricKey": m1, "position": {"x": 6, "y": 0, "w": 6, "h": 4}, "config": {"unit": units[m1], "threshold": thresholds[m1]}},
            {"id": f"open_{ev_id}_kpi", "type": "kpi", "title": f"Open {ev_label}s", "entityId": ev_id, "position": {"x": 0, "y": 4, "w": 4, "h": 2}, "config": {"aggregate": "count", "where": {"status": "open"}}},
            {"id": f"active_{ev_id}_table", "type": "alarm_table", "title": f"Active {ev_label}s", "entityId": ev_id, "position": {"x": 4, "y": 4, "w": 8, "h": 4}, "config": {}},
            {"id": f"{asset_id}_table", "type": "entity_table", "title": f"{asset_label}s", "entityId": asset_id, "position": {"x": 0, "y": 6, "w": 4, "h": 2}, "config": {}},
        ],
        "theme": copy.deepcopy(LIGHT_THEME if theme_mode == "light" else DARK_THEME),
        "navigation": {
            "brandTitle": dom["name"],
            "sidebarVisible": True,
            "sidebarPosition": "left",
            "items": [
                {"id": "overview", "label": "Overview", "icon": "gauge", "targetType": "dashboard"},
                {"id": f"{asset_id}s", "label": f"{asset_label}s", "icon": "box", "targetType": "entity", "entityId": asset_id},
                {"id": f"{ev_id}s", "label": f"{ev_label}s", "icon": "bell", "targetType": "entity", "entityId": ev_id, "badgeEntityId": ev_id, "badgeStatus": "open"},
            ],
        },
        "surfaces": {},
    }
    records = [
        {"id": f"{asset_id}-1", "entityId": asset_id, "data": {"name": f"{asset_label}-01", zone_field: zones[0], "status": "active", "capacity_pct": 80}},
        {"id": f"{ev_id}-1", "entityId": ev_id, "data": {"title": f"High {m0}", f"{asset_id}_id": f"{asset_id}-1", "status": "open", "note": ""}},
    ]
    return graph, records


def generate_examples(seed: int = 42) -> list[dict[str, Any]]:
    rng = random.Random(seed)
    examples: list[dict[str, Any]] = []

    for dom in TRAIN_DOMAINS:
        asset_id, asset_label, _, _ = dom["asset"]
        ev_id, ev_label = dom["event"]
        m0, m1, m2 = dom["metrics"]
        units = dom["units"]
        thresholds = dom["thresholds"]
        mod_id, mod_label, guard_field, close_action_id, nav_slug = dom["module"]

        for theme_mode in ("light", "dark"):
            graph, records = _make_base_graph(dom, theme_mode)
            accents = LIGHT_ACCENTS if theme_mode == "light" else DARK_ACCENTS

            # 1. T1: Add third metric timeseries with threshold below canvas
            examples.append({
                "domain": dom["id"],
                "tier": "T1",
                "graph": graph,
                "metrics": dom["metrics"],
                "records": records,
                "request": f"Add a full-width {m2} timeseries chart (unit '{units[m2]}', threshold {thresholds[m2]}) below the current canvas without overlapping.",
                "diff": {
                    "summary": f"Add full-width {m2} timeseries chart at y=8",
                    "ops": [
                        {
                            "op": "add_dashboard_block",
                            "block": {
                                "id": f"{m2}_chart",
                                "type": "timeseries",
                                "title": m2.replace("_", " ").title(),
                                "metricKey": m2,
                                "position": {"x": 0, "y": 8, "w": 12, "h": 4},
                                "config": {"unit": units[m2], "threshold": thresholds[m2]},
                            },
                        }
                    ],
                },
            })

            # 2. T1: Atomic side-by-side swap of the two top charts (tests final-state canvas validation!)
            examples.append({
                "domain": dom["id"],
                "tier": "T1",
                "graph": graph,
                "metrics": dom["metrics"],
                "records": records,
                "request": f"Swap {m0}_chart and {m1}_chart on the top row so {m1}_chart is on the left (x=0,w=6) and {m0}_chart is on the right (x=6,w=6).",
                "diff": {
                    "summary": f"Swap {m0}_chart and {m1}_chart positions on the top row",
                    "ops": [
                        {"op": "update_dashboard_block", "blockId": f"{m0}_chart", "changes": {"position": {"x": 6, "y": 0, "w": 6, "h": 4}}},
                        {"op": "update_dashboard_block", "blockId": f"{m1}_chart", "changes": {"position": {"x": 0, "y": 0, "w": 6, "h": 4}}},
                    ],
                },
            })

            # 3. T1: Remove second chart + widen first chart + add third metric KPI
            examples.append({
                "domain": dom["id"],
                "tier": "T1",
                "graph": graph,
                "metrics": dom["metrics"],
                "records": records,
                "request": f"Remove {m1}_chart, expand {m0}_chart to 8 columns (x=0,y=0,w=8,h=4), and add a 4-column {m2} KPI (aggregate latest, unit '{units[m2]}') beside it at x=8,y=0,w=4,h=4.",
                "diff": {
                    "summary": f"Replace {m1}_chart with widened {m0}_chart and {m2} KPI",
                    "ops": [
                        {"op": "remove_dashboard_block", "blockId": f"{m1}_chart"},
                        {"op": "update_dashboard_block", "blockId": f"{m0}_chart", "changes": {"position": {"x": 0, "y": 0, "w": 8, "h": 4}}},
                        {"op": "add_dashboard_block", "block": {"id": f"{m2}_kpi", "type": "kpi", "title": m2.replace("_", " ").title(), "metricKey": m2, "position": {"x": 8, "y": 0, "w": 4, "h": 4}, "config": {"aggregate": "latest", "unit": units[m2]}}},
                    ],
                },
            })

            # 4. T2: Full-shell Theme + Side Nav + Registered DOM Surface mutations (2 accent variants)
            for hex_color, color_name in rng.sample(accents, 2):
                sidebar_pos = rng.choice(["right", "collapsed"])
                density = rng.choice(["compact", "comfortable"])
                examples.append({
                    "domain": dom["id"],
                    "tier": "T2",
                    "graph": graph,
                    "metrics": dom["metrics"],
                    "records": records,
                    "active_context": {"selected_rune_id": f"block_active_{ev_id}_table"},
                    "request": f"Change theme accent to {hex_color} ({color_name}) with {density} density, move sidebar to {sidebar_pos}, and highlight block_active_{ev_id}_table.",
                    "diff": {
                        "summary": f"Apply {color_name} accent, set sidebar {sidebar_pos}, and highlight events panel",
                        "ops": [
                            {"op": "update_theme", "changes": {"accent": hex_color, "density": density}},
                            {"op": "update_navigation", "sidebarPosition": sidebar_pos},
                            {"op": "update_surface", "targetRuneId": f"block_active_{ev_id}_table", "changes": {"emphasis": "highlight", "accent": hex_color}},
                        ],
                    },
                })

            # 5. T2: Full Light <-> Dark WCAG AA theme flip + DOM header surface label
            target_theme = DARK_THEME if theme_mode == "light" else LIGHT_THEME
            target_mode_name = "dark control-room" if theme_mode == "light" else "clean light"
            examples.append({
                "domain": dom["id"],
                "tier": "T2",
                "graph": graph,
                "metrics": dom["metrics"],
                "records": records,
                "active_context": {"selected_rune_id": "shell_header"},
                "request": f"Switch the entire app to a {target_mode_name} theme preserving WCAG AA contrast and emphasize shell_header.",
                "diff": {
                    "summary": f"Switch to {target_mode_name} theme and emphasize header",
                    "ops": [
                        {"op": "update_theme", "changes": copy.deepcopy(target_theme)},
                        {"op": "update_surface", "targetRuneId": "shell_header", "changes": {"emphasis": "highlight"}},
                    ],
                },
            })

            # 6. T2: Rename nav item + hide/mute secondary chart DOM surface
            examples.append({
                "domain": dom["id"],
                "tier": "T2",
                "graph": graph,
                "metrics": dom["metrics"],
                "records": records,
                "active_context": {"selected_rune_id": f"nav_{ev_id}s"},
                "request": f"Rename nav_{ev_id}s label to 'Priority Alerts', mute block_{m1}_chart, and set radius to sm.",
                "diff": {
                    "summary": f"Rename {ev_id}s nav label, mute {m1}_chart, and set sm radius",
                    "ops": [
                        {"op": "update_navigation", "updateItems": [{"id": f"{ev_id}s", "changes": {"label": "Priority Alerts"}}]},
                        {"op": "update_surface", "targetRuneId": f"block_{m1}_chart", "changes": {"emphasis": "muted"}},
                        {"op": "update_theme", "changes": {"radius": "sm"}},
                    ],
                },
            })

            # 7. T3: Add entity linked to asset + dashboard table + nav item
            examples.append({
                "domain": dom["id"],
                "tier": "T3",
                "graph": graph,
                "metrics": dom["metrics"],
                "records": records,
                "request": f"Add an audit_check entity (auditor string required, {asset_id}_id reference required, passed boolean default false) linked to {asset_id}, show its table full-width at y=8, and add an Audits nav item.",
                "diff": {
                    "summary": f"Add audit_check entity linked to {asset_id} with table and nav item",
                    "ops": [
                        {
                            "op": "add_entity",
                            "entity": {
                                "id": "audit_check",
                                "label": "Audit Check",
                                "fields": [
                                    {"id": "auditor", "label": "Auditor", "type": "string", "required": True},
                                    {"id": f"{asset_id}_id", "label": asset_label, "type": "reference", "required": True},
                                    {"id": "passed", "label": "Passed", "type": "boolean", "defaultValue": False},
                                ],
                            },
                        },
                        {"op": "add_relation", "relation": {"id": f"audit_{asset_id}", "fromEntity": "audit_check", "fromField": f"{asset_id}_id", "toEntity": asset_id, "cardinality": "many_to_one", "label": "checks"}},
                        {"op": "add_dashboard_block", "block": {"id": "audits_table", "type": "entity_table", "title": "Audits", "entityId": "audit_check", "position": {"x": 0, "y": 8, "w": 12, "h": 4}, "config": {}}},
                        {"op": "update_navigation", "addItems": [{"id": "audits", "label": "Audits", "icon": "check", "targetType": "entity", "entityId": "audit_check"}]},
                    ],
                },
            })

            # 8. T4: Safe required add_field with non-empty default on existing records + require_non_empty guard
            examples.append({
                "domain": dom["id"],
                "tier": "T4",
                "graph": graph,
                "metrics": dom["metrics"],
                "records": records,
                "request": f"Add a required string field owner to {ev_id} with defaultValue 'ops' so existing records stay valid, and enforce require_non_empty on note when running close_{ev_id}.",
                "diff": {
                    "summary": f"Add required owner field with default 'ops' on {ev_id} and require note on close_{ev_id}",
                    "ops": [
                        {"op": "add_field", "entityId": ev_id, "field": {"id": "owner", "label": "Owner", "type": "string", "required": True, "defaultValue": "ops"}},
                        {"op": "add_guard", "actionId": f"close_{ev_id}", "guard": {"type": "require_non_empty", "field": "note", "errorMessage": f"Closing note is required for {ev_label}"}},
                    ],
                },
            })

            # 9. T4: Numeric compare + forbid_when action on asset + action_form
            examples.append({
                "domain": dom["id"],
                "tier": "T4",
                "graph": graph,
                "metrics": dom["metrics"],
                "records": records,
                "request": f"Add a set_capacity update action on {asset_id} forbidding offline status and requiring capacity_pct between 0 and 100, and add a 6-col action_form for it below the canvas.",
                "diff": {
                    "summary": f"Add guarded set_capacity action on {asset_id} with action form",
                    "ops": [
                        {
                            "op": "add_action",
                            "action": {
                                "id": "set_capacity",
                                "entityId": asset_id,
                                "label": "Set capacity",
                                "mutationType": "update",
                                "guards": [
                                    {"type": "forbid_when", "field": "status", "equals": "offline", "errorMessage": f"Offline {asset_label} cannot change capacity"},
                                    {"type": "numeric_compare", "field": "capacity_pct", "operator": "gte", "value": 0, "errorMessage": "Capacity must be >= 0"},
                                    {"type": "numeric_compare", "field": "capacity_pct", "operator": "lte", "value": 100, "errorMessage": "Capacity must be <= 100"},
                                ],
                            },
                        },
                        {"op": "add_dashboard_block", "block": {"id": "set_capacity_form", "type": "action_form", "title": "Set Capacity", "entityId": asset_id, "position": {"x": 0, "y": 8, "w": 6, "h": 4}, "config": {"actionId": "set_capacity"}}},
                    ],
                },
            })

            # 10. T5: Full-stack atomic module (entity + FK relation + create/close guarded actions + side-by-side table & form + nav item)
            examples.append({
                "domain": dom["id"],
                "tier": "T5",
                "graph": graph,
                "metrics": dom["metrics"],
                "records": records,
                "active_context": {"selected_entity": ev_id, "selected_record_id": f"{ev_id}-1"},
                "request": (
                    f"Add a {mod_id} entity (title required, {ev_id}_id reference required, status enum open/in_progress/closed default open, "
                    f"{guard_field} string) linked to {ev_id}, add create_{mod_id} and {close_action_id} guarded by require_non_empty on {guard_field}, "
                    f"place its table and create form side-by-side below the canvas, and add a {mod_label}s nav item with open badge."
                ),
                "diff": {
                    "summary": f"Add {mod_label} module linked to {ev_label} with {guard_field} close guard, canvas blocks, and nav item",
                    "ops": [
                        {
                            "op": "add_entity",
                            "entity": {
                                "id": mod_id,
                                "label": mod_label,
                                "fields": [
                                    {"id": "title", "label": "Title", "type": "string", "required": True},
                                    {"id": f"{ev_id}_id", "label": ev_label, "type": "reference", "required": True},
                                    {"id": "status", "label": "Status", "type": "enum", "required": True, "defaultValue": "open", "enumValues": ["open", "in_progress", "closed"]},
                                    {"id": guard_field, "label": guard_field.replace("_", " ").title(), "type": "string"},
                                ],
                            },
                        },
                        {"op": "add_relation", "relation": {"id": f"{mod_id}_{ev_id}", "fromEntity": mod_id, "fromField": f"{ev_id}_id", "toEntity": ev_id, "cardinality": "many_to_one", "label": "handles"}},
                        {"op": "add_action", "action": {"id": f"create_{mod_id}", "entityId": mod_id, "label": f"Create {mod_label}", "mutationType": "create"}},
                        {
                            "op": "add_action",
                            "action": {
                                "id": close_action_id,
                                "entityId": mod_id,
                                "label": f"Close {mod_label}",
                                "mutationType": "transition",
                                "targetField": "status",
                                "targetValue": "closed",
                                "guards": [
                                    {"type": "forbid_when", "field": "status", "equals": "closed", "errorMessage": f"{mod_label} is already closed"},
                                    {"type": "require_non_empty", "field": guard_field, "errorMessage": f"{guard_field} is required to close {mod_label}"},
                                ],
                            },
                        },
                        {"op": "add_dashboard_block", "block": {"id": f"{mod_id}_table", "type": "entity_table", "title": f"{mod_label}s", "entityId": mod_id, "position": {"x": 0, "y": 8, "w": 7, "h": 4}, "config": {}}},
                        {"op": "add_dashboard_block", "block": {"id": f"create_{mod_id}_form", "type": "action_form", "title": f"New {mod_label}", "entityId": mod_id, "position": {"x": 7, "y": 8, "w": 5, "h": 4}, "config": {"actionId": f"create_{mod_id}"}}},
                        {"op": "update_navigation", "addItems": [{"id": nav_slug, "label": f"{mod_label}s", "icon": "clipboard", "targetType": "entity", "entityId": mod_id, "badgeEntityId": mod_id, "badgeStatus": "open"}]},
                    ],
                },
            })

    return examples


def main() -> int:
    parser = argparse.ArgumentParser(description="Build verified SFT JSONL dataset for System-1 Qwen3-4B")
    parser.add_argument("--out-dir", default=str(MODEL_ROOT / "dataset" / "out"))
    args = parser.parse_args()

    out_dir = Path(args.out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)

    raw_examples = generate_examples()
    verified_rows: list[dict[str, Any]] = []
    failed = 0

    for ex in raw_examples:
        res = verify_and_apply(ex["graph"], ex["diff"], metrics=ex["metrics"], records=ex["records"])
        if not res.ok:
            failed += 1
            print(f"[SKIP FAIL] {ex['domain']}/{ex['tier']}: {res.error} {res.verification}", file=sys.stderr)
            continue

        user_prompt = format_user_prompt(
            ex["graph"],
            ex["request"],
            metrics=ex["metrics"],
            active_context=ex.get("active_context"),
        )
        verified_rows.append(
            {
                "messages": [
                    {"role": "system", "content": SYSTEM_PROMPT},
                    {"role": "user", "content": user_prompt},
                    {"role": "assistant", "content": json.dumps(ex["diff"], separators=(",", ":"))},
                ],
                "meta": {"domain": ex["domain"], "tier": ex["tier"]},
            }
        )

    rng = random.Random(42)
    rng.shuffle(verified_rows)
    split_idx = max(1, int(len(verified_rows) * 0.9))
    train_rows = verified_rows[:split_idx]
    val_rows = verified_rows[split_idx:]

    def _write_jsonl(path: Path, rows: list[dict[str, Any]]) -> None:
        with path.open("w", encoding="utf-8") as f:
            for row in rows:
                f.write(json.dumps({"messages": row["messages"]}, ensure_ascii=False) + "\n")

    _write_jsonl(out_dir / "sft_train.jsonl", train_rows)
    _write_jsonl(out_dir / "sft_val.jsonl", val_rows)

    print(f"Verified SFT dataset built: {len(verified_rows)} passed, {failed} rejected -> {out_dir}")
    print(f"  train: {len(train_rows)} rows | val: {len(val_rows)} rows")
    return 0 if failed == 0 else 1


if __name__ == "__main__":
    raise SystemExit(main())
