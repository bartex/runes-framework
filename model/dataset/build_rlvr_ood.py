#!/usr/bin/env python3
"""Build 200 hard out-of-domain RLVR prompts with declarative intent checks."""

from __future__ import annotations

import argparse
import copy
import json
import sys
from pathlib import Path
from typing import Any

MODEL_ROOT = Path(__file__).resolve().parents[1]
if str(MODEL_ROOT) not in sys.path:
    sys.path.insert(0, str(MODEL_ROOT))

from bench.prompts import SYSTEM_PROMPT, format_user_prompt, synthesize_live_metrics
from bench.scenarios import RUNES_BENCH_SCENARIOS
from bench.verify_bridge import verify_and_apply_batch
from dataset.build_sft import (
    DARK_ACCENTS,
    DARK_THEMES,
    LIGHT_ACCENTS,
    LIGHT_THEMES,
    TRAIN_DOMAINS,
)

OOD_PROMPT_TARGET = 200
VERIFY_CHUNK_SIZE = 100

CATEGORY_COUNTS = {
    "kpi_entity_vs_metric_trap": 34,
    "crowded_reflow_collision": 33,
    "vague_natural_discovery": 34,
    "nav_vs_surface_and_wcag": 33,
    "safe_migration_and_guards": 33,
    "open_ended_module_evolution": 33,
}

OOD_DOMAINS: list[dict[str, Any]] = [
    {
        "id": "crm_sales",
        "name": "CRM Pipeline",
        "asset": ("account", "Account", "region", ["emea", "amer", "apac"]),
        "asset_field": ("arr_k", "ARR kUSD", 240),
        "event": ("deal", "Deal"),
        "metrics": ["pipeline_value_k", "win_rate_pct", "cycle_days"],
        "units": {"pipeline_value_k": "kUSD", "win_rate_pct": "%", "cycle_days": "d"},
        "thresholds": {"pipeline_value_k": 420, "win_rate_pct": 55, "cycle_days": 45},
        "module": (
            "deal_review",
            "Deal Review",
            "review_note",
            "close_deal_review",
            "deal_reviews",
        ),
    },
    {
        "id": "erp_inventory",
        "name": "ERP Inventory",
        "asset": ("warehouse", "Warehouse", "site", ["rotterdam", "gdansk"]),
        "asset_field": ("capacity_units", "Capacity Units", 5000),
        "event": ("stockout", "Stockout"),
        "metrics": ["on_hand_units", "fill_rate_pct", "backorder_units"],
        "units": {
            "on_hand_units": "units",
            "fill_rate_pct": "%",
            "backorder_units": "units",
        },
        "thresholds": {
            "on_hand_units": 1200,
            "fill_rate_pct": 95,
            "backorder_units": 80,
        },
        "module": (
            "work_order",
            "Work Order",
            "work_note",
            "close_work_order",
            "work_orders",
        ),
    },
    {
        "id": "smart_building",
        "name": "Smart Building",
        "asset": ("hvac_zone", "HVAC Zone", "floor", ["floor_3", "floor_5"]),
        "asset_field": ("area_sqm", "Area sqm", 480),
        "event": ("comfort_alert", "Comfort Alert"),
        "metrics": ["zone_temp_c", "co2_ppm", "energy_kw"],
        "units": {"zone_temp_c": "°C", "co2_ppm": "ppm", "energy_kw": "kW"},
        "thresholds": {"zone_temp_c": 24.5, "co2_ppm": 900, "energy_kw": 40},
        "module": (
            "inspection",
            "Inspection",
            "inspector_note",
            "close_inspection",
            "inspections",
        ),
    },
    {
        "id": "ev_charging",
        "name": "EV Charging",
        "asset": ("charger", "Charger", "site", ["site_a", "site_b"]),
        "asset_field": ("rated_kw", "Rated kW", 150),
        "event": ("charging_fault", "Charging Fault"),
        "metrics": ["output_kw", "session_kwh", "connector_temp_c"],
        "units": {"output_kw": "kW", "session_kwh": "kWh", "connector_temp_c": "°C"},
        "thresholds": {"output_kw": 150, "session_kwh": 60, "connector_temp_c": 65},
        "module": (
            "field_repair",
            "Field Repair",
            "repair_note",
            "close_repair",
            "repairs",
        ),
    },
    {
        "id": "oil_pipeline",
        "name": "Oil Pipeline",
        "asset": (
            "pipeline_segment",
            "Pipeline Segment",
            "corridor",
            ["north_line", "south_line"],
        ),
        "asset_field": ("diameter_mm", "Diameter mm", 610),
        "event": ("leak_alarm", "Leak Alarm"),
        "metrics": ["flow_bpd", "pressure_bar", "vibration_mm_s"],
        "units": {"flow_bpd": "bpd", "pressure_bar": "bar", "vibration_mm_s": "mm/s"},
        "thresholds": {"flow_bpd": 12000, "pressure_bar": 55, "vibration_mm_s": 6},
        "module": (
            "inspection_ticket",
            "Inspection Ticket",
            "inspector_note",
            "close_inspection_ticket",
            "inspection_tickets",
        ),
    },
    {
        "id": "wind_offshore",
        "name": "Offshore Wind",
        "asset": (
            "wind_turbine",
            "Wind Turbine",
            "array",
            ["array_north", "array_south"],
        ),
        "asset_field": ("rated_mw", "Rated MW", 12),
        "event": ("blade_anomaly", "Blade Anomaly"),
        "metrics": ["power_mw", "wind_speed_m_s", "gearbox_temp_c"],
        "units": {"power_mw": "MW", "wind_speed_m_s": "m/s", "gearbox_temp_c": "°C"},
        "thresholds": {"power_mw": 12, "wind_speed_m_s": 18, "gearbox_temp_c": 75},
        "module": (
            "service_campaign",
            "Service Campaign",
            "crew_note",
            "close_campaign",
            "campaigns",
        ),
    },
    {
        "id": "pharma_coldroom",
        "name": "Pharma Coldroom",
        "asset": ("coldroom", "Cold Room", "site", ["site_alpha", "site_beta"]),
        "asset_field": ("volume_m3", "Volume m3", 85),
        "event": ("temp_excursion", "Temp Excursion"),
        "metrics": ["room_temp_c", "rh_pct", "door_open_min"],
        "units": {"room_temp_c": "°C", "rh_pct": "%", "door_open_min": "min"},
        "thresholds": {"room_temp_c": 8, "rh_pct": 65, "door_open_min": 5},
        "module": ("capa", "CAPA", "root_cause", "close_capa", "capas"),
    },
    {
        "id": "air_cargo",
        "name": "Air Cargo",
        "asset": ("uld", "ULD", "hub", ["fra", "ams"]),
        "asset_field": ("max_weight_kg", "Max Weight kg", 1800),
        "event": ("shipment_hold", "Shipment Hold"),
        "metrics": ["cargo_weight_kg", "dwell_min", "temp_c"],
        "units": {"cargo_weight_kg": "kg", "dwell_min": "min", "temp_c": "°C"},
        "thresholds": {"cargo_weight_kg": 1800, "dwell_min": 90, "temp_c": 25},
        "module": (
            "shipment_claim",
            "Shipment Claim",
            "resolution_note",
            "close_claim",
            "claims",
        ),
    },
]

OOD_TOPOLOGIES: list[dict[str, Any]] = [
    {
        "name": "tight_asymmetric",
        "positions": {
            "chart0": {"x": 0, "y": 0, "w": 5, "h": 3},
            "chart1": {"x": 7, "y": 1, "w": 5, "h": 4},
            "kpi": {"x": 0, "y": 4, "w": 3, "h": 2},
            "alarm_table": {"x": 4, "y": 5, "w": 4, "h": 3},
            "entity_table": {"x": 9, "y": 6, "w": 3, "h": 2},
        },
    },
    {
        "name": "sparse_gaps",
        "positions": {
            "chart0": {"x": 0, "y": 0, "w": 5, "h": 2},
            "chart1": {"x": 7, "y": 0, "w": 5, "h": 2},
            "kpi": {"x": 1, "y": 3, "w": 3, "h": 1},
            "alarm_table": {"x": 6, "y": 3, "w": 4, "h": 2},
            "entity_table": {"x": 0, "y": 5, "w": 4, "h": 2},
        },
    },
    {
        "name": "medium_asym",
        "positions": {
            "chart0": {"x": 0, "y": 0, "w": 6, "h": 4},
            "chart1": {"x": 6, "y": 1, "w": 6, "h": 3},
            "kpi": {"x": 0, "y": 5, "w": 4, "h": 2},
            "alarm_table": {"x": 5, "y": 4, "w": 7, "h": 3},
            "entity_table": {"x": 0, "y": 7, "w": 4, "h": 2},
        },
    },
]


def _topology_next_y(topology: dict[str, Any]) -> int:
    return max(pos["y"] + pos["h"] for pos in topology["positions"].values())


def _theme_for(mode: str, palette_index: int) -> dict[str, Any]:
    palettes = LIGHT_THEMES if mode == "light" else DARK_THEMES
    return copy.deepcopy(palettes[palette_index % len(palettes)])


def _ids_for(dom: dict[str, Any]) -> dict[str, str]:
    asset_id = dom["asset"][0]
    ev_id = dom["event"][0]
    m0, m1, _m2 = dom["metrics"]
    return {
        "chart0": f"{m0}_chart",
        "chart1": f"{m1}_chart",
        "kpi": f"open_{ev_id}_kpi",
        "alarm_table": f"active_{ev_id}_table",
        "entity_table": f"{asset_id}_table",
    }


def make_ood_base_graph(
    dom: dict[str, Any],
    theme_mode: str,
    palette_index: int,
    topology: dict[str, Any],
) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    asset_id, asset_label, zone_field, zones = dom["asset"]
    asset_field_id, asset_field_label, asset_field_default = dom["asset_field"]
    ev_id, ev_label = dom["event"]
    m0, m1, _m2 = dom["metrics"]
    units = dom["units"]
    thresholds = dom["thresholds"]
    ids = _ids_for(dom)
    positions = {
        ids["chart0"]: copy.deepcopy(topology["positions"]["chart0"]),
        ids["chart1"]: copy.deepcopy(topology["positions"]["chart1"]),
        ids["kpi"]: copy.deepcopy(topology["positions"]["kpi"]),
        ids["alarm_table"]: copy.deepcopy(topology["positions"]["alarm_table"]),
        ids["entity_table"]: copy.deepcopy(topology["positions"]["entity_table"]),
    }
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
                    {
                        "id": zone_field,
                        "label": "Zone",
                        "type": "enum",
                        "required": True,
                        "enumValues": zones,
                    },
                    {
                        "id": "status",
                        "label": "Status",
                        "type": "enum",
                        "required": True,
                        "defaultValue": "active",
                        "enumValues": ["active", "degraded", "offline"],
                    },
                    {
                        "id": asset_field_id,
                        "label": asset_field_label,
                        "type": "number",
                        "defaultValue": asset_field_default,
                    },
                ],
            },
            {
                "id": ev_id,
                "label": ev_label,
                "fields": [
                    {
                        "id": "title",
                        "label": "Title",
                        "type": "string",
                        "required": True,
                    },
                    {
                        "id": f"{asset_id}_id",
                        "label": asset_label,
                        "type": "reference",
                        "required": True,
                    },
                    {
                        "id": "status",
                        "label": "Status",
                        "type": "enum",
                        "required": True,
                        "defaultValue": "open",
                        "enumValues": ["open", "acked", "closed"],
                    },
                    {
                        "id": "severity",
                        "label": "Severity",
                        "type": "enum",
                        "required": True,
                        "defaultValue": "medium",
                        "enumValues": ["low", "medium", "high"],
                    },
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
                    {
                        "type": "forbid_when",
                        "field": "status",
                        "equals": "closed",
                        "errorMessage": "Already closed",
                    }
                ],
            }
        ],
        "dashboardBlocks": [
            {
                "id": ids["chart0"],
                "type": "timeseries",
                "title": m0.replace("_", " ").title(),
                "metricKey": m0,
                "position": positions[ids["chart0"]],
                "config": {"unit": units[m0], "threshold": thresholds[m0]},
            },
            {
                "id": ids["chart1"],
                "type": "timeseries",
                "title": m1.replace("_", " ").title(),
                "metricKey": m1,
                "position": positions[ids["chart1"]],
                "config": {"unit": units[m1], "threshold": thresholds[m1]},
            },
            {
                "id": ids["kpi"],
                "type": "kpi",
                "title": f"Open {ev_label}s",
                "entityId": ev_id,
                "position": positions[ids["kpi"]],
                "config": {"aggregate": "count", "where": {"status": "open"}},
            },
            {
                "id": ids["alarm_table"],
                "type": "alarm_table",
                "title": f"Active {ev_label}s",
                "entityId": ev_id,
                "position": positions[ids["alarm_table"]],
                "config": {},
            },
            {
                "id": ids["entity_table"],
                "type": "entity_table",
                "title": f"{asset_label}s",
                "entityId": asset_id,
                "position": positions[ids["entity_table"]],
                "config": {},
            },
        ],
        "theme": _theme_for(theme_mode, palette_index),
        "navigation": {
            "brandTitle": dom["name"],
            "sidebarVisible": True,
            "sidebarPosition": "left",
            "items": [
                {
                    "id": "overview",
                    "label": "Overview",
                    "icon": "gauge",
                    "targetType": "dashboard",
                },
                {
                    "id": f"{asset_id}s",
                    "label": f"{asset_label}s",
                    "icon": "box",
                    "targetType": "entity",
                    "entityId": asset_id,
                },
                {
                    "id": f"{ev_id}s",
                    "label": f"{ev_label}s",
                    "icon": "bell",
                    "targetType": "entity",
                    "entityId": ev_id,
                    "badgeEntityId": ev_id,
                    "badgeStatus": "open",
                },
            ],
        },
        "surfaces": {},
    }
    records = [
        {
            "id": f"{asset_id}-1",
            "entityId": asset_id,
            "data": {
                "name": f"{asset_label}-01",
                zone_field: zones[0],
                "status": "active",
                asset_field_id: asset_field_default,
            },
        },
        {
            "id": f"{asset_id}-2",
            "entityId": asset_id,
            "data": {
                "name": f"{asset_label}-02",
                zone_field: zones[1],
                "status": "degraded",
                asset_field_id: asset_field_default,
            },
        },
        {
            "id": f"{ev_id}-1",
            "entityId": ev_id,
            "data": {
                "title": f"High {m0}",
                f"{asset_id}_id": f"{asset_id}-1",
                "status": "open",
                "severity": "high",
                "note": "",
            },
        },
        {
            "id": f"{ev_id}-2",
            "entityId": ev_id,
            "data": {
                "title": f"Elevated {m1}",
                f"{asset_id}_id": f"{asset_id}-2",
                "status": "acked",
                "severity": "medium",
                "note": "acknowledged",
            },
        },
        {
            "id": f"{ev_id}-3",
            "entityId": ev_id,
            "data": {
                "title": f"Resolved {m0}",
                f"{asset_id}_id": f"{asset_id}-1",
                "status": "closed",
                "severity": "low",
                "note": "closed",
            },
        },
    ]
    return graph, records


def make_metric_summaries(graph: dict[str, Any], dom: dict[str, Any]) -> list[str]:
    m0, m1, m2 = dom["metrics"]
    units = dom["units"]
    thresholds = dom["thresholds"]
    asset_label = f"{dom['asset'][1]}-01"
    return synthesize_live_metrics(
        graph,
        dom["metrics"],
        asset_label=asset_label,
        asset_count=3,
        overrides={
            m0: {"latest": float(thresholds[m0]) + 10.0},
            m1: {"latest": float(thresholds[m1]) * 0.92},
            m2: {"latest": float(thresholds[m2]) * 0.5, "unit": units[m2]},
        },
    )


def _module_ops(
    dom: dict[str, Any], ctx: dict[str, Any], suffix: str = ""
) -> list[dict[str, Any]]:
    ev_id, ev_label = dom["event"]
    mod_id, mod_label, guard_field, _close_action_id, nav_slug = dom["module"]
    mod_id = f"{mod_id}{suffix}"
    nav_slug = f"{nav_slug}{suffix}"
    create_action_id = f"create_{mod_id}"
    close_action_id = f"close_{mod_id}"
    next_y = ctx["next_y"]
    return [
        {
            "op": "add_entity",
            "entity": {
                "id": mod_id,
                "label": mod_label,
                "fields": [
                    {
                        "id": "title",
                        "label": "Title",
                        "type": "string",
                        "required": True,
                    },
                    {
                        "id": f"{ev_id}_id",
                        "label": ev_label,
                        "type": "reference",
                        "required": True,
                    },
                    {
                        "id": "status",
                        "label": "Status",
                        "type": "enum",
                        "required": True,
                        "defaultValue": "open",
                        "enumValues": ["open", "in_progress", "closed"],
                    },
                    {
                        "id": guard_field,
                        "label": guard_field.replace("_", " ").title(),
                        "type": "string",
                    },
                ],
            },
        },
        {
            "op": "add_relation",
            "relation": {
                "id": f"{mod_id}_{ev_id}",
                "fromEntity": mod_id,
                "fromField": f"{ev_id}_id",
                "toEntity": ev_id,
                "cardinality": "many_to_one",
                "label": "handles",
            },
        },
        {
            "op": "add_action",
            "action": {
                "id": create_action_id,
                "entityId": mod_id,
                "label": f"Create {mod_label}",
                "mutationType": "create",
            },
        },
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
                    {
                        "type": "forbid_when",
                        "field": "status",
                        "equals": "closed",
                        "errorMessage": f"{mod_label} is already closed",
                    },
                    {
                        "type": "require_non_empty",
                        "field": guard_field,
                        "errorMessage": f"{guard_field} is required to close {mod_label}",
                    },
                ],
            },
        },
        {
            "op": "add_dashboard_block",
            "block": {
                "id": f"{mod_id}_table",
                "type": "entity_table",
                "title": f"{mod_label}s",
                "entityId": mod_id,
                "position": {"x": 0, "y": next_y, "w": 7, "h": 4},
                "config": {},
            },
        },
        {
            "op": "add_dashboard_block",
            "block": {
                "id": f"create_{mod_id}_form",
                "type": "action_form",
                "title": f"New {mod_label}",
                "entityId": mod_id,
                "position": {"x": 7, "y": next_y, "w": 5, "h": 4},
                "config": {"actionId": create_action_id},
            },
        },
        {
            "op": "update_navigation",
            "addItems": [
                {
                    "id": nav_slug,
                    "label": f"{mod_label}s",
                    "icon": "clipboard",
                    "targetType": "entity",
                    "entityId": mod_id,
                    "badgeEntityId": mod_id,
                    "badgeStatus": "open",
                }
            ],
        },
    ]


def _category_a(
    dom: dict[str, Any], ctx: dict[str, Any], variant: int
) -> tuple[str, dict[str, Any], list[dict[str, Any]], dict[str, Any] | None]:
    ev_id, ev_label = dom["event"]
    asset_id, asset_label = dom["asset"][0], dom["asset"][1]
    m2 = dom["metrics"][2]
    units = dom["units"]
    thresholds = dom["thresholds"]
    next_y = ctx["next_y"]
    metric_label = m2.replace("_", " ")
    configs = [
        (
            "open",
            ev_id,
            ev_label,
            8,
            4,
            0,
            8,
            f"how many {ev_label.lower()}s are still open",
        ),
        (
            "acked",
            ev_id,
            ev_label,
            6,
            6,
            0,
            6,
            f"how many {ev_label.lower()}s have been acknowledged but not closed",
        ),
        (
            "degraded",
            asset_id,
            asset_label,
            7,
            5,
            0,
            7,
            f"how many {asset_label.lower()}s are degraded right now",
        ),
        (
            "closed",
            ev_id,
            ev_label,
            8,
            4,
            4,
            0,
            f"how many {ev_label.lower()}s are already closed",
        ),
    ]
    status, entity_id, entity_label, chart_w, kpi_w, chart_x, kpi_x, phrase = configs[
        variant % 4
    ]
    chart_block = {
        "id": f"{m2}_live_chart",
        "type": "timeseries",
        "title": metric_label.title(),
        "metricKey": m2,
        "position": {"x": chart_x, "y": next_y, "w": chart_w, "h": 4},
        "config": {"unit": units[m2], "threshold": thresholds[m2]},
    }
    kpi_block = {
        "id": f"{status}_{entity_id}_count_kpi",
        "type": "kpi",
        "title": f"{status.title()} {entity_label}s",
        "entityId": entity_id,
        "position": {"x": kpi_x, "y": next_y, "w": kpi_w, "h": 4},
        "config": {"aggregate": "count", "where": {"status": status}},
    }
    if variant % 4 == 3:
        request = (
            f"Nobody is plotting the {metric_label} sensor yet. At the bottom of the dashboard, put a "
            f"{kpi_w}-column counter on the left for {phrase}, and a {chart_w}-column trend for "
            f"{metric_label} on the right, same row, with no overlap."
        )
    else:
        side = "next to it" if variant % 4 == 0 else "beside it"
        request = (
            f"The {metric_label} telemetry still has no chart. Add a {chart_w}-column trend for it "
            f"at the bottom and {side} a {kpi_w}-column KPI showing {phrase}, both on the same row."
        )
    diff = {
        "summary": f"Add {m2} chart and {status} {entity_label} KPI at y={next_y}",
        "ops": [
            {"op": "add_dashboard_block", "block": chart_block},
            {"op": "add_dashboard_block", "block": kpi_block},
        ],
    }
    checks = [
        {
            "type": "has_block_matching",
            "block_type": "timeseries",
            "metricKey": m2,
            "min_w": chart_w,
            "min_y": next_y,
        },
        {
            "type": "has_block_matching",
            "block_type": "kpi",
            "entityId": entity_id,
            "where": {"status": status},
            "min_w": kpi_w,
            "min_y": next_y,
        },
        {
            "type": "new_blocks_same_row",
            "block_types": ["timeseries", "kpi"],
            "min_count": 2,
        },
    ]
    if variant % 4 == 3:
        checks[1]["x"] = 0
        checks[0]["x"] = kpi_w
    return request, diff, checks, None


def _category_b(
    dom: dict[str, Any], ctx: dict[str, Any], variant: int
) -> tuple[str, dict[str, Any], list[dict[str, Any]], dict[str, Any] | None]:
    m0, m1, m2 = dom["metrics"]
    units = dom["units"]
    thresholds = dom["thresholds"]
    ids = ctx["ids"]
    positions = ctx["positions"]
    next_y = ctx["next_y"]
    m2_label = m2.replace("_", " ")
    if variant % 4 == 0:
        ops = [
            {
                "op": "update_dashboard_block",
                "blockId": ids["chart0"],
                "changes": {"position": {"x": 0, "y": 0, "w": 8, "h": 3}},
            },
            {
                "op": "update_dashboard_block",
                "blockId": ids["chart1"],
                "changes": {"position": {"x": 0, "y": next_y, "w": 6, "h": 4}},
            },
            {
                "op": "add_dashboard_block",
                "block": {
                    "id": f"{m2}_latest_kpi",
                    "type": "kpi",
                    "title": f"{m2_label.title()} Latest",
                    "metricKey": m2,
                    "position": {"x": 8, "y": 0, "w": 4, "h": 3},
                    "config": {"aggregate": "latest", "unit": units[m2]},
                },
            },
        ]
        request = (
            f"The first trend chart is too cramped. Widen it to 8 columns at the top left, put a "
            f"4-column latest {m2_label} KPI right beside it on the same row, and move the other "
            f"trend chart below everything so nothing overlaps."
        )
        checks = [
            {
                "type": "has_block_matching",
                "block_type": "timeseries",
                "metricKey": m0,
                "min_w": 8,
            },
            {
                "type": "has_block_matching",
                "block_type": "kpi",
                "metricKey": m2,
                "min_w": 4,
            },
            {
                "type": "has_block_matching",
                "block_type": "timeseries",
                "metricKey": m1,
                "min_y": next_y,
            },
        ]
    elif variant % 4 == 1:
        ops = [
            {
                "op": "update_dashboard_block",
                "blockId": ids["chart0"],
                "changes": {"position": copy.deepcopy(positions[ids["chart1"]])},
            },
            {
                "op": "update_dashboard_block",
                "blockId": ids["chart1"],
                "changes": {"position": copy.deepcopy(positions[ids["chart0"]])},
            },
        ]
        request = (
            "Swap the positions of the two trend charts on this tight canvas without creating any "
            "overlap with the other blocks."
        )
        pos0 = positions[ids["chart0"]]
        pos1 = positions[ids["chart1"]]
        checks = [
            {
                "type": "has_block_matching",
                "block_type": "timeseries",
                "metricKey": m0,
                "x": pos1["x"],
                "y": pos1["y"],
            },
            {
                "type": "has_block_matching",
                "block_type": "timeseries",
                "metricKey": m1,
                "x": pos0["x"],
                "y": pos0["y"],
            },
        ]
    elif variant % 4 == 2:
        ops = [
            {"op": "remove_dashboard_block", "blockId": ids["chart1"]},
            {
                "op": "update_dashboard_block",
                "blockId": ids["chart0"],
                "changes": {"position": {"x": 0, "y": 0, "w": 8, "h": 3}},
            },
            {
                "op": "add_dashboard_block",
                "block": {
                    "id": f"{m2}_latest_kpi",
                    "type": "kpi",
                    "title": f"{m2_label.title()} Latest",
                    "metricKey": m2,
                    "position": {"x": 8, "y": 0, "w": 4, "h": 3},
                    "config": {"aggregate": "latest", "unit": units[m2]},
                },
            },
        ]
        request = (
            f"Replace the second trend chart with a wider 8-column version of the first one, and "
            f"tuck a 4-column latest {m2_label} KPI beside it on the same row."
        )
        checks = [
            {
                "type": "has_block_matching",
                "block_type": "timeseries",
                "metricKey": m0,
                "min_w": 8,
            },
            {
                "type": "has_block_matching",
                "block_type": "kpi",
                "metricKey": m2,
                "min_w": 4,
            },
            {"type": "no_block_matching", "block_type": "timeseries", "metricKey": m1},
        ]
    else:
        ops = [
            {
                "op": "update_dashboard_block",
                "blockId": ids["chart1"],
                "changes": {"position": {"x": 0, "y": next_y, "w": 6, "h": 4}},
            },
            {
                "op": "add_dashboard_block",
                "block": {
                    "id": f"{m2}_chart",
                    "type": "timeseries",
                    "title": m2_label.title(),
                    "metricKey": m2,
                    "position": {"x": 6, "y": next_y, "w": 6, "h": 4},
                    "config": {"unit": units[m2], "threshold": thresholds[m2]},
                },
            },
        ]
        request = (
            f"Move the second trend chart below every block on the left (6 columns), and place a "
            f"6-column {m2_label} trend right next to it on the same row."
        )
        checks = [
            {
                "type": "has_block_matching",
                "block_type": "timeseries",
                "metricKey": m1,
                "min_y": next_y,
                "x": 0,
            },
            {
                "type": "has_block_matching",
                "block_type": "timeseries",
                "metricKey": m2,
                "min_y": next_y,
                "x": 6,
            },
            {"type": "blocks_same_row", "metric_keys": [m1, m2], "min_count": 2},
        ]
    diff = {
        "summary": f"Reflow crowded canvas for {dom['id']} variant {variant % 4}",
        "ops": ops,
    }
    return request, diff, checks, None


def _category_c(
    dom: dict[str, Any], ctx: dict[str, Any], variant: int
) -> tuple[str, dict[str, Any], list[dict[str, Any]], dict[str, Any] | None]:
    ev_id, ev_label = dom["event"]
    _m0, m2 = dom["metrics"][0], dom["metrics"][2]
    units = dom["units"]
    thresholds = dom["thresholds"]
    ids = ctx["ids"]
    next_y = ctx["next_y"]
    m2_label = m2.replace("_", " ")
    active_context: dict[str, Any] | None = None
    if variant % 5 == 0:
        ops = [
            {
                "op": "add_dashboard_block",
                "block": {
                    "id": f"{m2}_live_chart",
                    "type": "timeseries",
                    "title": m2_label.title(),
                    "metricKey": m2,
                    "position": {"x": 0, "y": next_y, "w": 12, "h": 4},
                    "config": {"unit": units[m2], "threshold": thresholds[m2]},
                },
            },
            {
                "op": "update_surface",
                "targetRuneId": f"block_{ids['alarm_table']}",
                "changes": {"emphasis": "highlight"},
            },
        ]
        request = (
            f"operators cant see the unplotted sensor - chart {m2_label} at the bottom and "
            f"highlight the alerts panel"
        )
        checks = [
            {
                "type": "has_block_matching",
                "block_type": "timeseries",
                "metricKey": m2,
                "min_w": 8,
                "min_y": next_y,
            },
            {
                "type": "surface_check",
                "target_rune_id": f"block_{ids['alarm_table']}",
                "changes": {"emphasis": "highlight"},
            },
        ]
    elif variant % 5 == 1:
        dark_theme = _theme_for("dark", ctx["palette_index"] + 1)
        ops = [
            {"op": "update_theme", "changes": dark_theme},
            {"op": "update_navigation", "sidebarPosition": "collapsed"},
        ]
        request = "make it crisp dark mode and collapse the sidebar"
        checks = [
            {"type": "theme_dark_or_light", "mode": "dark"},
            {"type": "sidebar_position", "value": "collapsed"},
        ]
    elif variant % 5 == 2:
        target = ids["alarm_table"] if variant % 2 == 0 else ids["kpi"]
        active_context = {"selected_rune_id": f"block_{target}"}
        ops = [
            {
                "op": "update_surface",
                "targetRuneId": f"block_{target}",
                "changes": {"hidden": True},
            }
        ]
        request = "hide this panel"
        checks = [
            {
                "type": "surface_check",
                "target_rune_id": f"block_{target}",
                "changes": {"hidden": True},
            }
        ]
    elif variant % 5 == 3:
        nav_id = f"{ev_id}s"
        new_label = f"Open {ev_label}s" if variant % 2 == 0 else f"{ev_label} Queue"
        active_context = {"selected_rune_id": f"nav_{nav_id}"}
        ops = [
            {
                "op": "update_navigation",
                "updateItems": [{"id": nav_id, "changes": {"label": new_label}}],
            }
        ]
        request = f"rename the tab I clicked to {new_label}"
        checks = [{"type": "nav_item_label", "label": new_label}]
    else:
        target = ids["chart1"] if variant % 2 == 0 else ids["alarm_table"]
        active_context = {"selected_rune_id": f"block_{target}"}
        ops = [
            {
                "op": "update_surface",
                "targetRuneId": f"block_{target}",
                "changes": {"emphasis": "highlight"},
            }
        ]
        request = "highlight what I selected"
        checks = [
            {
                "type": "surface_check",
                "target_rune_id": f"block_{target}",
                "changes": {"emphasis": "highlight"},
            }
        ]
    diff = {"summary": f"Apply vague operator request for {dom['id']}", "ops": ops}
    return request, diff, checks, active_context


def _category_d(
    dom: dict[str, Any], ctx: dict[str, Any], variant: int
) -> tuple[str, dict[str, Any], list[dict[str, Any]], dict[str, Any] | None]:
    asset_id, asset_label = dom["asset"][0], dom["asset"][1]
    ev_id, ev_label = dom["event"]
    ids = ctx["ids"]
    targets = [
        ("overview", "Overview", ["Home", "Command Center", "Ops Home"]),
        (
            f"{ev_id}s",
            f"{ev_label}s",
            [f"Active {ev_label}s", f"{ev_label} Queue", f"Open {ev_label}s"],
        ),
        (
            f"{asset_id}s",
            f"{asset_label}s",
            [f"{asset_label} Registry", f"{asset_label} Fleet", f"All {asset_label}s"],
        ),
    ]
    nav_id, old_label, labels = targets[variant % 3]
    new_label = labels[(variant // 3) % len(labels)]
    mode = "dark" if (variant // 3) % 2 == 0 else "light"
    surface_on_nav = (variant // 6) % 2 == 0
    collapse_sidebar = variant % 4 == 0
    nav_op: dict[str, Any] = {
        "op": "update_navigation",
        "updateItems": [{"id": nav_id, "changes": {"label": new_label}}],
    }
    if collapse_sidebar:
        nav_op["sidebarPosition"] = "collapsed"
    surface_target = (
        f"nav_{nav_id}" if surface_on_nav else f"block_{ids['alarm_table']}"
    )
    ops: list[dict[str, Any]] = [
        nav_op,
        {
            "op": "update_surface",
            "targetRuneId": surface_target,
            "changes": {"emphasis": "highlight"},
        },
        {
            "op": "update_theme",
            "changes": _theme_for(mode, ctx["palette_index"] + variant),
        },
    ]
    surface_desc = (
        f"the renamed {new_label} tab"
        if surface_on_nav
        else f"the active {ev_label}s table"
    )
    theme_word = "dark" if mode == "dark" else "high-contrast light"
    request = (
        f"Rename the {old_label} tab in the sidebar to '{new_label}' and make {surface_desc} stand out. "
        f"Switch the whole app to a {theme_word} theme."
    )
    if collapse_sidebar:
        request += " Also collapse the sidebar."
    checks: list[dict[str, Any]] = [
        {"type": "nav_item_label", "label": new_label},
        {
            "type": "surface_check",
            "target_rune_id": surface_target,
            "changes": {"emphasis": "highlight"},
        },
        {"type": "theme_dark_or_light", "mode": mode, "min_contrast": 4.5},
    ]
    if collapse_sidebar:
        checks.append({"type": "sidebar_position", "value": "collapsed"})
    diff = {
        "summary": f"Rename {old_label} nav tab, highlight surface, switch to {mode} theme",
        "ops": ops,
    }
    return request, diff, checks, None


def _category_e(
    dom: dict[str, Any], ctx: dict[str, Any], variant: int
) -> tuple[str, dict[str, Any], list[dict[str, Any]], dict[str, Any] | None]:
    ev_id, ev_label = dom["event"]
    asset_id, asset_label = dom["asset"][0], dom["asset"][1]
    if variant % 5 == 0:
        ops = [
            {
                "op": "add_field",
                "entityId": asset_id,
                "field": {
                    "id": "priority_score",
                    "label": "Priority Score",
                    "type": "number",
                    "required": True,
                    "defaultValue": 5,
                },
            },
            {
                "op": "add_action",
                "action": {
                    "id": f"score_{asset_id}",
                    "entityId": asset_id,
                    "label": f"Score {asset_label}",
                    "mutationType": "update",
                    "guards": [
                        {
                            "type": "numeric_compare",
                            "field": "priority_score",
                            "operator": "gte",
                            "value": 0,
                            "errorMessage": "Score must be >= 0",
                        },
                        {
                            "type": "numeric_compare",
                            "field": "priority_score",
                            "operator": "lte",
                            "value": 100,
                            "errorMessage": "Score must be <= 100",
                        },
                    ],
                },
            },
        ]
        request = (
            f"Add a required priority score (default 5) to {asset_label}s and give me an update action "
            f"to score them, bounded between 0 and 100."
        )
        checks = [
            {
                "type": "added_required_field_with_default",
                "entity_id": asset_id,
                "field_type": "number",
            },
            {
                "type": "has_action_matching",
                "entity_id": asset_id,
                "mutation_type": "update",
                "guard_type": "numeric_compare",
            },
            {
                "type": "has_guard_type",
                "entity_id": asset_id,
                "guard_type": "numeric_compare",
                "field": "priority_score",
                "operator": "gte",
                "value": 0,
            },
            {
                "type": "has_guard_type",
                "entity_id": asset_id,
                "guard_type": "numeric_compare",
                "field": "priority_score",
                "operator": "lte",
                "value": 100,
            },
        ]
    elif variant % 5 == 1:
        ops = [
            {
                "op": "add_field",
                "entityId": ev_id,
                "field": {
                    "id": "review_owner",
                    "label": "Review Owner",
                    "type": "string",
                    "required": True,
                    "defaultValue": "qa",
                },
            },
            {
                "op": "add_action",
                "action": {
                    "id": f"escalate_{ev_id}",
                    "entityId": ev_id,
                    "label": "Escalate",
                    "mutationType": "update",
                    "guards": [
                        {
                            "type": "forbid_when",
                            "field": "status",
                            "equals": "closed",
                            "errorMessage": "Closed records cannot be escalated",
                        },
                        {
                            "type": "require_non_empty",
                            "field": "review_owner",
                            "errorMessage": "Review owner is required",
                        },
                    ],
                },
            },
        ]
        request = (
            f"Add a required review owner field (default 'qa') to {ev_label}s and an escalate update "
            f"action that refuses closed records and needs a non-empty review owner."
        )
        checks = [
            {
                "type": "added_required_field_with_default",
                "entity_id": ev_id,
                "field_type": "string",
            },
            {
                "type": "has_action_matching",
                "entity_id": ev_id,
                "mutation_type": "update",
            },
            {
                "type": "has_guard_type",
                "entity_id": ev_id,
                "guard_type": "forbid_when",
                "field": "status",
                "equals": "closed",
            },
            {
                "type": "has_guard_type",
                "entity_id": ev_id,
                "guard_type": "require_non_empty",
                "field": "review_owner",
            },
        ]
    elif variant % 5 == 2:
        ops = [
            {
                "op": "add_field",
                "entityId": ev_id,
                "field": {
                    "id": "risk_score",
                    "label": "Risk Score",
                    "type": "number",
                    "required": True,
                    "defaultValue": 3,
                },
            },
            {
                "op": "add_guard",
                "actionId": f"close_{ev_id}",
                "guard": {
                    "type": "require_non_empty",
                    "field": "note",
                    "errorMessage": f"Note is required to close {ev_label}",
                },
            },
            {
                "op": "add_guard",
                "actionId": f"close_{ev_id}",
                "guard": {
                    "type": "numeric_compare",
                    "field": "risk_score",
                    "operator": "lte",
                    "value": 10,
                    "errorMessage": "Risk score must be at most 10 to close",
                },
            },
        ]
        request = (
            f"Add a required risk score (default 3) to {ev_label}s. Make closing a {ev_label.lower()} "
            f"require a note and a risk score no higher than 10."
        )
        checks = [
            {
                "type": "added_required_field_with_default",
                "entity_id": ev_id,
                "field_type": "number",
            },
            {
                "type": "has_guard_type",
                "action_id": f"close_{ev_id}",
                "guard_type": "require_non_empty",
                "field": "note",
            },
            {
                "type": "has_guard_type",
                "action_id": f"close_{ev_id}",
                "guard_type": "numeric_compare",
                "field": "risk_score",
                "operator": "lte",
                "value": 10,
            },
        ]
    elif variant % 5 == 3:
        ops = [
            {
                "op": "add_field",
                "entityId": ev_id,
                "field": {
                    "id": "last_audit",
                    "label": "Last Audit",
                    "type": "datetime",
                    "required": True,
                    "defaultValue": "2026-01-01T00:00:00Z",
                },
            },
            {
                "op": "add_action",
                "action": {
                    "id": f"ack_{ev_id}",
                    "entityId": ev_id,
                    "label": "Acknowledge",
                    "mutationType": "transition",
                    "targetField": "status",
                    "targetValue": "acked",
                    "guards": [
                        {
                            "type": "forbid_when",
                            "field": "status",
                            "equals": "closed",
                            "errorMessage": "Closed records cannot be acknowledged",
                        },
                        {
                            "type": "require_non_empty",
                            "field": "note",
                            "errorMessage": "A note is required to acknowledge",
                        },
                    ],
                },
            },
        ]
        request = (
            f"Add a required last audit timestamp (default 2026-01-01T00:00:00Z) to {ev_label}s and an "
            f"acknowledge action that sets status to acked, is blocked once closed, and needs a note."
        )
        checks = [
            {
                "type": "added_required_field_with_default",
                "entity_id": ev_id,
                "field_type": "datetime",
            },
            {
                "type": "has_action_matching",
                "entity_id": ev_id,
                "mutation_type": "transition",
                "target_field": "status",
                "target_value": "acked",
            },
            {
                "type": "has_guard_type",
                "entity_id": ev_id,
                "guard_type": "forbid_when",
                "field": "status",
                "equals": "closed",
            },
            {
                "type": "has_guard_type",
                "entity_id": ev_id,
                "guard_type": "require_non_empty",
                "field": "note",
            },
        ]
    else:
        ops = [
            {
                "op": "add_field",
                "entityId": ev_id,
                "field": {
                    "id": "close_note",
                    "label": "Close Note",
                    "type": "string",
                    "required": True,
                    "defaultValue": "pending",
                },
            },
            {
                "op": "add_action",
                "action": {
                    "id": f"reopen_{ev_id}",
                    "entityId": ev_id,
                    "label": "Reopen",
                    "mutationType": "transition",
                    "targetField": "status",
                    "targetValue": "open",
                    "guards": [
                        {
                            "type": "forbid_when",
                            "field": "status",
                            "equals": "open",
                            "errorMessage": "Already open",
                        },
                        {
                            "type": "require_non_empty",
                            "field": "close_note",
                            "errorMessage": "Close note is required to reopen",
                        },
                    ],
                },
            },
        ]
        request = (
            f"Add a required close note (default 'pending') to {ev_label}s and a reopen action that "
            f"only works when status is not open and requires a non-empty close note."
        )
        checks = [
            {
                "type": "added_required_field_with_default",
                "entity_id": ev_id,
                "field_type": "string",
            },
            {
                "type": "has_action_matching",
                "entity_id": ev_id,
                "mutation_type": "transition",
                "target_field": "status",
                "target_value": "open",
            },
            {
                "type": "has_guard_type",
                "entity_id": ev_id,
                "guard_type": "forbid_when",
                "field": "status",
                "equals": "open",
            },
            {
                "type": "has_guard_type",
                "entity_id": ev_id,
                "guard_type": "require_non_empty",
                "field": "close_note",
            },
        ]
    diff = {
        "summary": f"Safe migration and guards for {dom['id']} variant {variant % 5}",
        "ops": ops,
    }
    return request, diff, checks, None


def _category_f(
    dom: dict[str, Any], ctx: dict[str, Any], variant: int
) -> tuple[str, dict[str, Any], list[dict[str, Any]], dict[str, Any] | None]:
    ev_id, ev_label = dom["event"]
    _mod_id, mod_label, guard_field, _close_action_id, _nav_slug = dom["module"]
    ops = _module_ops(dom, ctx)
    accent_hex, accent_name = (
        LIGHT_ACCENTS if ctx["theme_mode"] == "light" else DARK_ACCENTS
    )[ctx["variant"] % len(LIGHT_ACCENTS)]
    checks: list[dict[str, Any]] = [
        {
            "type": "has_entity_with_relation",
            "to_entity": ev_id,
            "min_fields": 4,
            "new_entity": True,
            "require_create_action": True,
            "require_close_action": True,
        },
        {
            "type": "has_guard_type",
            "guard_type": "require_non_empty",
            "new_entity": True,
        },
        {
            "type": "has_guard_type",
            "guard_type": "forbid_when",
            "new_entity": True,
            "field": "status",
            "equals": "closed",
        },
        {
            "type": "nav_item_label",
            "label": f"{mod_label}s",
            "badge_required": True,
        },
        {
            "type": "new_blocks_same_row",
            "block_types": ["entity_table", "action_form"],
            "min_count": 2,
        },
    ]
    request = (
        f"Build a full {mod_label} workflow tied to each {ev_label} - a title, status, and a "
        f"{guard_field.replace('_', ' ')} that must be filled before closing. Give it a table and "
        f"a new-{mod_label.lower()} form side by side at the bottom, plus a sidebar entry with an "
        f"open count badge."
    )
    if variant % 5 == 1:
        ops.append(
            {
                "op": "update_theme",
                "changes": {"accent": accent_hex, "density": "compact"},
            }
        )
        request += f" Also switch the accent to {accent_hex} ({accent_name}) and use compact density."
        checks.append(
            {
                "type": "theme_matches",
                "accent": accent_hex,
                "density": "compact",
            }
        )
    elif variant % 5 == 2:
        ops.append(
            {
                "op": "update_surface",
                "targetRuneId": f"block_{ctx['ids']['alarm_table']}",
                "changes": {"emphasis": "highlight"},
            }
        )
        ops.append(
            {
                "op": "update_surface",
                "targetRuneId": "shell_header",
                "changes": {"emphasis": "highlight"},
            }
        )
        request += f" Also highlight both the active {ev_label}s table and the header."
        checks.append(
            {
                "type": "surface_check",
                "target_rune_id": f"block_{ctx['ids']['alarm_table']}",
                "changes": {"emphasis": "highlight"},
            }
        )
        checks.append(
            {
                "type": "surface_check",
                "target_rune_id": "shell_header",
                "changes": {"emphasis": "highlight"},
            }
        )
    elif variant % 5 == 3:
        ops.append(
            {
                "op": "update_theme",
                "changes": {"accent": accent_hex, "density": "compact"},
            }
        )
        ops.append(
            {
                "op": "update_surface",
                "targetRuneId": f"block_{ctx['ids']['alarm_table']}",
                "changes": {"emphasis": "highlight"},
            }
        )
        request += (
            f" Also switch the accent to {accent_hex} ({accent_name}) with compact density and "
            f"highlight the active {ev_label}s table."
        )
        checks.append(
            {
                "type": "theme_matches",
                "accent": accent_hex,
                "density": "compact",
            }
        )
        checks.append(
            {
                "type": "surface_check",
                "target_rune_id": f"block_{ctx['ids']['alarm_table']}",
                "changes": {"emphasis": "highlight"},
            }
        )
    elif variant % 5 == 4:
        ops.append(
            {
                "op": "update_theme",
                "changes": {"accent": accent_hex, "density": "compact"},
            }
        )
        ops.append(
            {
                "op": "update_surface",
                "targetRuneId": f"block_{ctx['ids']['alarm_table']}",
                "changes": {"emphasis": "highlight"},
            }
        )
        ops.append(
            {
                "op": "update_surface",
                "targetRuneId": "shell_header",
                "changes": {"emphasis": "highlight"},
            }
        )
        request += (
            f" Also switch the accent to {accent_hex} ({accent_name}) with compact density and "
            f"highlight both the active {ev_label}s table and the header."
        )
        checks.append(
            {
                "type": "theme_matches",
                "accent": accent_hex,
                "density": "compact",
            }
        )
        checks.append(
            {
                "type": "surface_check",
                "target_rune_id": f"block_{ctx['ids']['alarm_table']}",
                "changes": {"emphasis": "highlight"},
            }
        )
        checks.append(
            {
                "type": "surface_check",
                "target_rune_id": "shell_header",
                "changes": {"emphasis": "highlight"},
            }
        )
    diff = {
        "summary": f"Add {mod_label} module for {dom['id']} with {len(ops)} ops",
        "ops": ops,
    }
    return (
        request,
        diff,
        checks,
        {"selected_entity": ev_id, "selected_record_id": f"{ev_id}-1"},
    )


CATEGORY_BUILDERS = {
    "kpi_entity_vs_metric_trap": _category_a,
    "crowded_reflow_collision": _category_b,
    "vague_natural_discovery": _category_c,
    "nav_vs_surface_and_wcag": _category_d,
    "safe_migration_and_guards": _category_e,
    "open_ended_module_evolution": _category_f,
}


def assert_ood_disjoint() -> None:
    ood_domains = {dom["id"] for dom in OOD_DOMAINS}
    sft_domains = {dom["id"] for dom in TRAIN_DOMAINS}
    bench_domains = {sc.domain for sc in RUNES_BENCH_SCENARIOS}
    overlap_sft = ood_domains & sft_domains
    overlap_bench = ood_domains & bench_domains
    if overlap_sft or overlap_bench:
        raise ValueError(f"OOD domain overlap: sft={overlap_sft} bench={overlap_bench}")
    ood_graphs = {f"{dom['id']}_app" for dom in OOD_DOMAINS}
    sft_graphs = {f"{dom['id']}_app" for dom in TRAIN_DOMAINS}
    bench_graphs = {sc.graph["id"] for sc in RUNES_BENCH_SCENARIOS}
    if ood_graphs & sft_graphs or ood_graphs & bench_graphs:
        raise ValueError("OOD graph id overlap with SFT or bench")
    if len(ood_domains) != 8:
        raise ValueError(f"Expected 8 OOD domains, got {len(ood_domains)}")


def generate_ood_examples() -> list[dict[str, Any]]:
    assert_ood_disjoint()
    examples: list[dict[str, Any]] = []
    global_index = 0
    for category, count in CATEGORY_COUNTS.items():
        builder = CATEGORY_BUILDERS[category]
        for local_index in range(count):
            dom = OOD_DOMAINS[(global_index + local_index) % len(OOD_DOMAINS)]
            theme_mode = "light" if (global_index + local_index) % 2 == 0 else "dark"
            topology = OOD_TOPOLOGIES[
                (global_index + local_index) % len(OOD_TOPOLOGIES)
            ]
            palette_index = (global_index + local_index) % 4
            variant = local_index // len(OOD_DOMAINS)
            graph, records = make_ood_base_graph(
                dom, theme_mode, palette_index, topology
            )
            ids = _ids_for(dom)
            positions = {
                ids["chart0"]: copy.deepcopy(topology["positions"]["chart0"]),
                ids["chart1"]: copy.deepcopy(topology["positions"]["chart1"]),
                ids["kpi"]: copy.deepcopy(topology["positions"]["kpi"]),
                ids["alarm_table"]: copy.deepcopy(topology["positions"]["alarm_table"]),
                ids["entity_table"]: copy.deepcopy(
                    topology["positions"]["entity_table"]
                ),
            }
            ctx = {
                "ids": ids,
                "positions": positions,
                "next_y": _topology_next_y(topology),
                "palette_index": palette_index,
                "theme_mode": theme_mode,
                "variant": variant,
            }
            request, diff, checks, active_context = builder(dom, ctx, variant)
            summaries = make_metric_summaries(graph, dom)
            user_prompt = format_user_prompt(
                graph,
                request,
                metrics=dom["metrics"],
                active_context=active_context,
                include_dom_tree=True,
                metric_summaries=summaries,
            )
            examples.append(
                {
                    "id": f"rlvr_ood_{category}_{local_index:03d}",
                    "domain": dom["id"],
                    "tier": category,
                    "messages": [
                        {"role": "system", "content": SYSTEM_PROMPT},
                        {"role": "user", "content": user_prompt},
                    ],
                    "graph": graph,
                    "metrics": dom["metrics"],
                    "records": records,
                    "max_expected_ops": len(diff["ops"]),
                    "intent_checks": checks,
                    "request": request,
                    "active_context": active_context,
                    "metric_summaries": summaries,
                    "diff": diff,
                }
            )
            global_index += 1
    if len(examples) != OOD_PROMPT_TARGET:
        raise ValueError(
            f"Expected {OOD_PROMPT_TARGET} OOD prompts, got {len(examples)}"
        )
    return examples


def to_public_row(example: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": example["id"],
        "domain": example["domain"],
        "tier": example["tier"],
        "messages": example["messages"],
        "graph": example["graph"],
        "metrics": example["metrics"],
        "records": example["records"],
        "max_expected_ops": example["max_expected_ops"],
        "intent_checks": example["intent_checks"],
    }


def verify_examples(examples: list[dict[str, Any]]) -> list[Any]:
    results: list[Any] = []
    for start in range(0, len(examples), VERIFY_CHUNK_SIZE):
        chunk = examples[start : start + VERIFY_CHUNK_SIZE]
        batch_inputs = [
            {
                "graph": ex["graph"],
                "diff": ex["diff"],
                "metrics": ex["metrics"],
                "records": ex["records"],
            }
            for ex in chunk
        ]
        results.extend(verify_and_apply_batch(batch_inputs))
    return results


def _write_jsonl(path: Path, rows: list[dict[str, Any]]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8") as handle:
        for row in rows:
            handle.write(json.dumps(row, ensure_ascii=False) + "\n")


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Build 200 hard OOD RLVR prompts with intent checks"
    )
    parser.add_argument("--out-dir", default=str(MODEL_ROOT / "dataset" / "out"))
    args = parser.parse_args()
    examples = generate_ood_examples()
    results = verify_examples(examples)
    failed = 0
    public_rows: list[dict[str, Any]] = []
    for example, result in zip(examples, results, strict=True):
        if not result.ok:
            failed += 1
            print(
                f"[OOD FAIL] {example['id']}: {result.error} {result.verification}",
                file=sys.stderr,
            )
            continue
        public_rows.append(to_public_row(example))
    if failed:
        return 1
    out_path = Path(args.out_dir) / "rlvr_prompts.jsonl"
    _write_jsonl(out_path, public_rows)
    print(
        f"OOD RLVR prompts built: {len(public_rows)} passed, {failed} rejected -> {out_path}"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
