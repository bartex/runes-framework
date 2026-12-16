"""Synthetic multi-domain SFT & RLVR dataset builder for Muse Glimmer 30B (LoRA rank 16).

Verified 100% through framework/scripts/verify-cli.ts.
Strictly disjoint from runes-bench domains/IDs (16 separate training domains:
energy_grid, biotech_lab, cold_chain, fin_payments, robotics_cell, maritime_port,
datacenter_cooling, water_treatment, rail_telemetry, solar_farm, semiconductor_fab,
warehouse_agv, hospital_icu, telecom_ran, mining_haulage, aviation_mro) and covers
3 canvas topologies, 4 Light + 4 Dark WCAG AA palettes, Light<->Dark flips, DOM
surface mutations, context-selected edits, safe required backfills, guards,
Data Discovery (T6), multi-step modules, and an RLVR hard-prompt export.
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

from bench.prompts import SYSTEM_PROMPT, format_user_prompt, synthesize_live_metrics
from bench.scenarios import RUNES_BENCH_SCENARIOS
from bench.verify_bridge import verify_and_apply_batch

LIGHT_THEMES: list[dict[str, Any]] = [
    {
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
    },
    {
        "background": "#f6f3ee",
        "surface": "#fffdf9",
        "surfaceAlt": "#f1ece4",
        "border": "#ded5c8",
        "text": "#1b1712",
        "textMuted": "#5f564b",
        "accent": "#a64b07",
        "danger": "#b42318",
        "warning": "#8a4b00",
        "success": "#146c43",
        "radius": "md",
        "density": "comfortable",
    },
    {
        "background": "#eef2f6",
        "surface": "#ffffff",
        "surfaceAlt": "#e7edf3",
        "border": "#cfd9e4",
        "text": "#0f1a24",
        "textMuted": "#4d5d6c",
        "accent": "#0f766e",
        "danger": "#b91c1c",
        "warning": "#8a5300",
        "success": "#166534",
        "radius": "md",
        "density": "comfortable",
    },
    {
        "background": "#f3f1f8",
        "surface": "#ffffff",
        "surfaceAlt": "#ebe7f3",
        "border": "#d8d2e6",
        "text": "#17131f",
        "textMuted": "#5a5368",
        "accent": "#5b21b6",
        "danger": "#be123c",
        "warning": "#92400e",
        "success": "#047857",
        "radius": "md",
        "density": "comfortable",
    },
]

DARK_THEMES: list[dict[str, Any]] = [
    {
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
    },
    {
        "background": "#071312",
        "surface": "#0e1f1d",
        "surfaceAlt": "#142b28",
        "border": "#23413d",
        "text": "#e6f4f1",
        "textMuted": "#93b3ad",
        "accent": "#2dd4bf",
        "danger": "#f87171",
        "warning": "#fbbf24",
        "success": "#4ade80",
        "radius": "md",
        "density": "comfortable",
    },
    {
        "background": "#100b1a",
        "surface": "#191227",
        "surfaceAlt": "#221935",
        "border": "#352a4d",
        "text": "#efeaf8",
        "textMuted": "#a79bbd",
        "accent": "#c084fc",
        "danger": "#fb7185",
        "warning": "#fbbf24",
        "success": "#34d399",
        "radius": "md",
        "density": "comfortable",
    },
    {
        "background": "#101214",
        "surface": "#181c20",
        "surfaceAlt": "#20262b",
        "border": "#313a42",
        "text": "#f1f3f5",
        "textMuted": "#a0abb5",
        "accent": "#f59e0b",
        "danger": "#f87171",
        "warning": "#fbbf24",
        "success": "#4ade80",
        "radius": "md",
        "density": "comfortable",
    },
]

TOPOLOGIES: list[dict[str, Any]] = [
    {
        "name": "sparse",
        "next_y": 4,
        "positions": {
            "chart0": {"x": 0, "y": 0, "w": 6, "h": 2},
            "chart1": {"x": 6, "y": 0, "w": 6, "h": 2},
            "kpi": {"x": 0, "y": 2, "w": 4, "h": 1},
            "entity_table": {"x": 4, "y": 2, "w": 4, "h": 1},
            "alarm_table": {"x": 8, "y": 2, "w": 4, "h": 2},
        },
    },
    {
        "name": "medium",
        "next_y": 8,
        "positions": {
            "chart0": {"x": 0, "y": 0, "w": 6, "h": 4},
            "chart1": {"x": 6, "y": 0, "w": 6, "h": 4},
            "kpi": {"x": 0, "y": 4, "w": 4, "h": 2},
            "alarm_table": {"x": 4, "y": 4, "w": 8, "h": 4},
            "entity_table": {"x": 0, "y": 6, "w": 4, "h": 2},
        },
    },
    {
        "name": "asymmetric",
        "next_y": 9,
        "positions": {
            "chart0": {"x": 0, "y": 0, "w": 5, "h": 3},
            "chart1": {"x": 7, "y": 2, "w": 5, "h": 4},
            "kpi": {"x": 0, "y": 4, "w": 3, "h": 2},
            "alarm_table": {"x": 3, "y": 4, "w": 4, "h": 3},
            "entity_table": {"x": 0, "y": 7, "w": 4, "h": 2},
        },
    },
]

TRAIN_DOMAINS: list[dict[str, Any]] = [
    {
        "id": "energy_grid",
        "name": "Microgrid Ops",
        "asset": ("substation", "Substation", "feeder_id", ["north", "south", "east"]),
        "event": ("fault", "Grid Fault"),
        "metrics": ["voltage_kv", "frequency_hz", "load_mw"],
        "units": {"voltage_kv": "kV", "frequency_hz": "Hz", "load_mw": "MW"},
        "thresholds": {"voltage_kv": 240, "frequency_hz": 50.5, "load_mw": 85},
        "module": (
            "dispatch_ticket",
            "Dispatch Ticket",
            "crew_note",
            "close_dispatch",
            "dispatches",
        ),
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
        "module": (
            "spoilage_claim",
            "Spoilage Claim",
            "inspector_notes",
            "approve_spoilage",
            "spoilage",
        ),
    },
    {
        "id": "fin_payments",
        "name": "Payments Risk",
        "asset": ("gateway", "Payment Gateway", "region", ["us", "eu", "apac"]),
        "event": ("flag", "Risk Flag"),
        "metrics": ["auth_rate", "fraud_bps", "tps"],
        "units": {"auth_rate": "%", "fraud_bps": "bps", "tps": "tx/s"},
        "thresholds": {"auth_rate": 98, "fraud_bps": 25, "tps": 4000},
        "module": (
            "dispute_case",
            "Dispute Case",
            "resolution_summary",
            "resolve_dispute",
            "disputes",
        ),
    },
    {
        "id": "robotics_cell",
        "name": "Robotics Cell",
        "asset": ("robot", "Robot Arm", "line", ["line_1", "line_2"]),
        "event": ("estop", "Safety E-Stop"),
        "metrics": ["torque_nm", "cycle_ms", "servo_temp"],
        "units": {"torque_nm": "Nm", "cycle_ms": "ms", "servo_temp": "°C"},
        "thresholds": {"torque_nm": 120, "cycle_ms": 950, "servo_temp": 75},
        "module": (
            "maint_order",
            "Maintenance Order",
            "verification_note",
            "close_maint",
            "maintenance",
        ),
    },
    {
        "id": "maritime_port",
        "name": "Port Crane Ops",
        "asset": ("crane", "Gantry Crane", "berth", ["berth_1", "berth_2"]),
        "event": ("warning_event", "Crane Warning"),
        "metrics": ["wind_gust", "hoist_tons", "hyd_pressure"],
        "units": {"wind_gust": "kt", "hoist_tons": "t", "hyd_pressure": "bar"},
        "thresholds": {"wind_gust": 38, "hoist_tons": 45, "hyd_pressure": 280},
        "module": (
            "safety_permit",
            "Safety Permit",
            "signoff_reason",
            "approve_permit",
            "permits",
        ),
    },
    {
        "id": "datacenter_cooling",
        "name": "Data Center Cooling",
        "asset": (
            "cooling_unit",
            "Cooling Unit",
            "hall",
            ["hall_a", "hall_b", "hall_c"],
        ),
        "event": ("thermal_alarm", "Thermal Alarm"),
        "metrics": ["supply_temp", "chiller_kw", "coolant_flow"],
        "units": {"supply_temp": "°C", "chiller_kw": "kW", "coolant_flow": "L/min"},
        "thresholds": {"supply_temp": 24, "chiller_kw": 420, "coolant_flow": 180},
        "module": (
            "cooling_order",
            "Cooling Work Order",
            "tech_note",
            "close_cooling_order",
            "cooling_orders",
        ),
    },
    {
        "id": "water_treatment",
        "name": "Water Treatment",
        "asset": (
            "pump_station",
            "Pump Station",
            "basin",
            ["north_basin", "south_basin"],
        ),
        "event": ("quality_alert", "Quality Alert"),
        "metrics": ["turbidity_ntu", "chlorine_mg_l", "pump_pressure"],
        "units": {
            "turbidity_ntu": "NTU",
            "chlorine_mg_l": "mg/L",
            "pump_pressure": "bar",
        },
        "thresholds": {
            "turbidity_ntu": 1.5,
            "chlorine_mg_l": 2.2,
            "pump_pressure": 6.5,
        },
        "module": (
            "sampling_log",
            "Sampling Log",
            "lab_note",
            "close_sampling_log",
            "sampling_logs",
        ),
    },
    {
        "id": "rail_telemetry",
        "name": "Rail Telemetry",
        "asset": ("locomotive", "Locomotive", "corridor", ["east_line", "west_line"]),
        "event": ("track_fault", "Track Fault"),
        "metrics": ["axle_temp", "brake_bar", "traction_kv"],
        "units": {"axle_temp": "°C", "brake_bar": "bar", "traction_kv": "kV"},
        "thresholds": {"axle_temp": 85, "brake_bar": 4.2, "traction_kv": 1.8},
        "module": (
            "fault_case",
            "Rail Fault Case",
            "inspector_note",
            "close_fault_case",
            "fault_cases",
        ),
    },
    {
        "id": "solar_farm",
        "name": "Solar Farm",
        "asset": ("inverter", "Inverter", "array", ["array_a", "array_b", "array_c"]),
        "event": ("output_dip", "Output Dip"),
        "metrics": ["dc_voltage", "panel_temp", "ac_output_kw"],
        "units": {"dc_voltage": "V", "panel_temp": "°C", "ac_output_kw": "kW"},
        "thresholds": {"dc_voltage": 900, "panel_temp": 62, "ac_output_kw": 240},
        "module": (
            "maintenance_log",
            "Maintenance Log",
            "technician_note",
            "close_maintenance_log",
            "maintenance_logs",
        ),
    },
    {
        "id": "semiconductor_fab",
        "name": "Semiconductor Fab",
        "asset": ("litho_tool", "Lithography Tool", "bay", ["fab_1", "fab_2"]),
        "event": ("process_drift", "Process Drift"),
        "metrics": ["overlay_nm", "chamber_pressure", "wafer_temp"],
        "units": {"overlay_nm": "nm", "chamber_pressure": "mTorr", "wafer_temp": "°C"},
        "thresholds": {"overlay_nm": 4.5, "chamber_pressure": 120, "wafer_temp": 180},
        "module": (
            "fab_deviation",
            "Fab Deviation",
            "quality_note",
            "close_fab_deviation",
            "fab_deviations",
        ),
    },
    {
        "id": "warehouse_agv",
        "name": "Warehouse AGV Fleet",
        "asset": ("agv", "AGV", "aisle", ["aisle_1", "aisle_2", "aisle_3"]),
        "event": ("docking_fault", "Docking Fault"),
        "metrics": ["battery_pct", "payload_kg", "lidar_errors"],
        "units": {"battery_pct": "%", "payload_kg": "kg", "lidar_errors": "count"},
        "thresholds": {"battery_pct": 20, "payload_kg": 600, "lidar_errors": 3},
        "module": (
            "agv_task",
            "AGV Task",
            "operator_note",
            "close_agv_task",
            "agv_tasks",
        ),
    },
    {
        "id": "hospital_icu",
        "name": "Hospital ICU",
        "asset": ("ventilator", "Ventilator", "ward", ["icu_a", "icu_b"]),
        "event": ("clinical_alert", "Clinical Alert"),
        "metrics": ["tidal_volume", "spo2_pct", "airway_pressure"],
        "units": {"tidal_volume": "mL", "spo2_pct": "%", "airway_pressure": "cmH2O"},
        "thresholds": {"tidal_volume": 520, "spo2_pct": 94, "airway_pressure": 28},
        "module": (
            "nursing_review",
            "Nursing Review",
            "nurse_note",
            "close_nursing_review",
            "nursing_reviews",
        ),
    },
    {
        "id": "telecom_ran",
        "name": "Telecom RAN",
        "asset": ("cell_site", "Cell Site", "cluster", ["metro_north", "metro_south"]),
        "event": ("cell_outage", "Cell Outage"),
        "metrics": ["rsrp_dbm", "drop_rate_pct", "backhaul_mbps"],
        "units": {"rsrp_dbm": "dBm", "drop_rate_pct": "%", "backhaul_mbps": "Mbps"},
        "thresholds": {"rsrp_dbm": -95, "drop_rate_pct": 2.5, "backhaul_mbps": 300},
        "module": (
            "field_ticket",
            "Field Ticket",
            "field_note",
            "close_field_ticket",
            "field_tickets",
        ),
    },
    {
        "id": "mining_haulage",
        "name": "Mining Haulage",
        "asset": ("haul_truck", "Haul Truck", "pit", ["pit_east", "pit_west"]),
        "event": ("tyre_warning", "Tyre Warning"),
        "metrics": ["tyre_pressure", "engine_hours", "payload_tonnes"],
        "units": {"tyre_pressure": "kPa", "engine_hours": "h", "payload_tonnes": "t"},
        "thresholds": {
            "tyre_pressure": 620,
            "engine_hours": 8500,
            "payload_tonnes": 220,
        },
        "module": (
            "safety_check",
            "Safety Check",
            "supervisor_note",
            "close_safety_check",
            "safety_checks",
        ),
    },
    {
        "id": "aviation_mro",
        "name": "Aviation MRO",
        "asset": ("turbofan", "Turbofan", "hangar", ["hangar_1", "hangar_2"]),
        "event": ("airworthiness_alert", "Airworthiness Alert"),
        "metrics": ["egt_temp", "oil_pressure", "vibration_ips"],
        "units": {"egt_temp": "°C", "oil_pressure": "psi", "vibration_ips": "ips"},
        "thresholds": {"egt_temp": 760, "oil_pressure": 48, "vibration_ips": 0.8},
        "module": (
            "mro_task",
            "MRO Task",
            "engineer_note",
            "close_mro_task",
            "mro_tasks",
        ),
    },
]

LIGHT_ACCENTS = [
    ("#a64b07", "industrial amber"),
    ("#0f766e", "deep teal"),
    ("#1d4ed8", "cobalt blue"),
    ("#b91c1c", "signal crimson"),
    ("#7c3aed", "royal violet"),
    ("#be185d", "berry magenta"),
    ("#0e7490", "ocean cyan"),
    ("#4d7c0f", "olive green"),
]

DARK_ACCENTS = [
    ("#f59e0b", "amber"),
    ("#10b981", "emerald"),
    ("#a855f7", "violet"),
    ("#06b6d4", "cyan"),
    ("#fb7185", "rose"),
    ("#84cc16", "lime"),
    ("#60a5fa", "sky blue"),
    ("#f472b6", "pink"),
]

VERIFY_CHUNK_SIZE = 150
RLVR_PROMPT_TARGET = 250


def _positions(
    topology: dict[str, Any], ids: dict[str, str]
) -> dict[str, dict[str, Any]]:
    raw = topology["positions"]
    return {
        ids["chart0"]: copy.deepcopy(raw["chart0"]),
        ids["chart1"]: copy.deepcopy(raw["chart1"]),
        ids["kpi"]: copy.deepcopy(raw["kpi"]),
        ids["alarm_table"]: copy.deepcopy(raw["alarm_table"]),
        ids["entity_table"]: copy.deepcopy(raw["entity_table"]),
    }


def _make_base_graph(
    dom: dict[str, Any],
    theme_mode: str,
    palette_index: int,
    topology: dict[str, Any],
) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    asset_id, asset_label, zone_field, zones = dom["asset"]
    ev_id, ev_label = dom["event"]
    m0, m1, _m2 = dom["metrics"]
    units = dom["units"]
    thresholds = dom["thresholds"]
    palette = (
        LIGHT_THEMES[palette_index % len(LIGHT_THEMES)]
        if theme_mode == "light"
        else DARK_THEMES[palette_index % len(DARK_THEMES)]
    )
    ids = {
        "chart0": f"{m0}_chart",
        "chart1": f"{m1}_chart",
        "kpi": f"open_{ev_id}_kpi",
        "alarm_table": f"active_{ev_id}_table",
        "entity_table": f"{asset_id}_table",
    }
    positions = _positions(topology, ids)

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
                        "id": "capacity_pct",
                        "label": "Capacity %",
                        "type": "number",
                        "defaultValue": 75,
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
                    },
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
        "theme": copy.deepcopy(palette),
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
                "capacity_pct": 80,
            },
        },
        {
            "id": f"{ev_id}-1",
            "entityId": ev_id,
            "data": {
                "title": f"High {m0}",
                f"{asset_id}_id": f"{asset_id}-1",
                "status": "open",
                "note": "",
            },
        },
    ]
    return graph, records


def _group_context(
    dom: dict[str, Any], theme_mode: str, palette_index: int, topology: dict[str, Any]
) -> dict[str, Any]:
    asset_id, asset_label, zone_field, zones = dom["asset"]
    ev_id, ev_label = dom["event"]
    m0, m1, m2 = dom["metrics"]
    units = dom["units"]
    thresholds = dom["thresholds"]
    mod_id, mod_label, guard_field, close_action_id, nav_slug = dom["module"]
    next_y = topology["next_y"]
    ids = {
        "chart0": f"{m0}_chart",
        "chart1": f"{m1}_chart",
        "kpi": f"open_{ev_id}_kpi",
        "alarm_table": f"active_{ev_id}_table",
        "entity_table": f"{asset_id}_table",
    }
    positions = _positions(topology, ids)
    return {
        "dom": dom,
        "theme_mode": theme_mode,
        "palette_index": palette_index,
        "topology": topology,
        "topology_name": topology["name"],
        "next_y": next_y,
        "ids": ids,
        "positions": positions,
        "asset_id": asset_id,
        "asset_label": asset_label,
        "zone_field": zone_field,
        "zones": zones,
        "ev_id": ev_id,
        "ev_label": ev_label,
        "m0": m0,
        "m1": m1,
        "m2": m2,
        "units": units,
        "thresholds": thresholds,
        "mod_id": mod_id,
        "mod_label": mod_label,
        "guard_field": guard_field,
        "close_action_id": close_action_id,
        "nav_slug": nav_slug,
    }


def _standard_metrics(ctx: dict[str, Any]) -> list[str]:
    m0, m1, m2 = ctx["m0"], ctx["m1"], ctx["m2"]
    units = ctx["units"]
    thresholds = ctx["thresholds"]
    return synthesize_live_metrics(
        ctx["graph"],
        ctx["dom"]["metrics"],
        asset_label=f"{ctx['asset_label']}-01",
        asset_count=3,
        overrides={
            m0: {"latest": float(thresholds[m0]) + 10.0},
            m1: {"latest": float(thresholds[m1]) * 0.92},
            m2: {"latest": float(thresholds[m2]) * 0.5, "unit": units[m2]},
        },
    )


def _add_example(
    examples: list[dict[str, Any]],
    ctx: dict[str, Any],
    *,
    tier: str,
    request: str,
    diff: dict[str, Any],
    active_context: dict[str, Any] | None = None,
    metric_summaries: list[str] | None = None,
    include_dom_tree: bool | None = None,
    max_expected_ops: int | None = None,
) -> None:
    row: dict[str, Any] = {
        "domain": ctx["dom"]["id"],
        "tier": tier,
        "graph": ctx["graph"],
        "metrics": ctx["dom"]["metrics"],
        "records": ctx["records"],
        "request": request,
        "diff": diff,
    }
    if active_context is not None:
        row["active_context"] = active_context
    if metric_summaries is not None:
        row["metric_summaries"] = metric_summaries
    if include_dom_tree is not None:
        row["include_dom_tree"] = include_dom_tree
    if max_expected_ops is not None:
        row["max_expected_ops"] = max_expected_ops
    examples.append(row)


def _t1_examples(examples: list[dict[str, Any]], ctx: dict[str, Any]) -> None:
    m2 = ctx["m2"]
    units = ctx["units"]
    thresholds = ctx["thresholds"]
    ids = ctx["ids"]
    positions = ctx["positions"]
    next_y = ctx["next_y"]

    diff_m2 = {
        "summary": f"Add full-width {m2} timeseries chart at y={next_y}",
        "ops": [
            {
                "op": "add_dashboard_block",
                "block": {
                    "id": f"{m2}_chart",
                    "type": "timeseries",
                    "title": m2.replace("_", " ").title(),
                    "metricKey": m2,
                    "position": {"x": 0, "y": next_y, "w": 12, "h": 4},
                    "config": {"unit": units[m2], "threshold": thresholds[m2]},
                },
            }
        ],
    }
    requests = [
        f"Add a full-width {m2} timeseries chart (unit '{units[m2]}', threshold {thresholds[m2]}) at x=0,y={next_y},w=12,h=4 without overlapping.",
        f"Put a 12-col live chart for {m2} ({units[m2]}, limit {thresholds[m2]}) below the current canvas at y={next_y}.",
        f"need {m2} trend full width at the bottom y={next_y}, alert threshold {thresholds[m2]} {units[m2]}",
    ]
    for request in requests:
        _add_example(examples, ctx, tier="T1", request=request, diff=diff_m2)

    diff_swap = {
        "summary": f"Swap {ids['chart0']} and {ids['chart1']} positions",
        "ops": [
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
        ],
    }
    for request in [
        f"Swap {ids['chart0']} and {ids['chart1']} on the top row so {ids['chart1']} takes {positions[ids['chart1']]} and {ids['chart0']} takes {positions[ids['chart0']]}.",
        f"flip the two top charts: put {ids['chart1']} where {ids['chart0']} was and {ids['chart0']} where {ids['chart1']} was",
    ]:
        _add_example(examples, ctx, tier="T1", request=request, diff=diff_swap)

    chart0 = positions[ids["chart0"]]
    diff_replace = {
        "summary": f"Replace {ids['chart1']} with widened {ids['chart0']} and {m2} KPI",
        "ops": [
            {"op": "remove_dashboard_block", "blockId": ids["chart1"]},
            {
                "op": "update_dashboard_block",
                "blockId": ids["chart0"],
                "changes": {
                    "position": {"x": 0, "y": chart0["y"], "w": 8, "h": chart0["h"]}
                },
            },
            {
                "op": "add_dashboard_block",
                "block": {
                    "id": f"{m2}_kpi",
                    "type": "kpi",
                    "title": m2.replace("_", " ").title(),
                    "metricKey": m2,
                    "position": {"x": 8, "y": chart0["y"], "w": 4, "h": chart0["h"]},
                    "config": {"aggregate": "latest", "unit": units[m2]},
                },
            },
        ],
    }
    _add_example(
        examples,
        ctx,
        tier="T1",
        request=(
            f"Remove {ids['chart1']}, expand {ids['chart0']} to 8 columns at x=0,y={chart0['y']},h={chart0['h']}, "
            f"and add a 4-column latest {m2} KPI ({units[m2]}) at x=8,y={chart0['y']},h={chart0['h']}."
        ),
        diff=diff_replace,
    )

    diff_move = {
        "summary": f"Move {ids['chart1']} below the canvas and add {m2} chart beside it",
        "ops": [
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
                    "title": m2.replace("_", " ").title(),
                    "metricKey": m2,
                    "position": {"x": 6, "y": next_y, "w": 6, "h": 4},
                    "config": {"unit": units[m2], "threshold": thresholds[m2]},
                },
            },
        ],
    }
    _add_example(
        examples,
        ctx,
        tier="T1",
        request=(
            f"Move {ids['chart1']} down to x=0,y={next_y},w=6,h=4 and add a 6-col {m2} timeseries chart "
            f"({units[m2]}, threshold {thresholds[m2]}) beside it at x=6,y={next_y},w=6,h=4."
        ),
        diff=diff_move,
    )


def _t2_examples(
    examples: list[dict[str, Any]], ctx: dict[str, Any], rng: random.Random
) -> None:
    dom = ctx["dom"]
    ev_id, ev_label = ctx["ev_id"], ctx["ev_label"]
    ids = ctx["ids"]
    theme_mode = ctx["theme_mode"]
    palette_index = ctx["palette_index"]
    accents = LIGHT_ACCENTS if theme_mode == "light" else DARK_ACCENTS
    picked = rng.sample(accents, 2)
    sidebar_pos = "right" if (palette_index + len(dom["id"])) % 2 == 0 else "collapsed"
    density = "compact" if (palette_index + len(dom["id"])) % 2 == 1 else "comfortable"

    for hex_color, color_name in picked:
        diff_shell = {
            "summary": f"Apply {color_name} accent, set sidebar {sidebar_pos}, and highlight events panel",
            "ops": [
                {
                    "op": "update_theme",
                    "changes": {"accent": hex_color, "density": density},
                },
                {"op": "update_navigation", "sidebarPosition": sidebar_pos},
                {
                    "op": "update_surface",
                    "targetRuneId": f"block_{ids['alarm_table']}",
                    "changes": {"emphasis": "highlight", "accent": hex_color},
                },
            ],
        }
        for request in [
            f"Change theme accent to {hex_color} ({color_name}) with {density} density, move sidebar to {sidebar_pos}, and highlight block_{ids['alarm_table']}.",
            f"restyle shell: {color_name} accent {hex_color}, {density} spacing, sidebar on {sidebar_pos}, emphasize the active {ev_label} panel",
        ]:
            _add_example(
                examples,
                ctx,
                tier="T2",
                active_context={"selected_rune_id": f"block_{ids['alarm_table']}"},
                request=request,
                diff=diff_shell,
            )

    opposite_themes = DARK_THEMES if theme_mode == "light" else LIGHT_THEMES
    target_theme = opposite_themes[(palette_index + 1) % len(opposite_themes)]
    target_mode_name = "dark control-room" if theme_mode == "light" else "clean light"
    diff_flip = {
        "summary": f"Switch to {target_mode_name} theme and emphasize header",
        "ops": [
            {"op": "update_theme", "changes": copy.deepcopy(target_theme)},
            {
                "op": "update_surface",
                "targetRuneId": "shell_header",
                "changes": {"emphasis": "highlight"},
            },
        ],
    }
    for request in [
        f"Switch the entire app to a {target_mode_name} theme preserving WCAG AA contrast and emphasize shell_header.",
        f"flip UI colors to {target_mode_name} mode with readable AA contrast and highlight the top header bar",
    ]:
        _add_example(
            examples,
            ctx,
            tier="T2",
            active_context={"selected_rune_id": "shell_header"},
            request=request,
            diff=diff_flip,
        )

    diff_nav = {
        "summary": f"Rename {ev_id}s nav label, mute {ids['chart1']}, and set sm radius",
        "ops": [
            {
                "op": "update_navigation",
                "updateItems": [
                    {"id": f"{ev_id}s", "changes": {"label": "Priority Alerts"}}
                ],
            },
            {
                "op": "update_surface",
                "targetRuneId": f"block_{ids['chart1']}",
                "changes": {"emphasis": "muted"},
            },
            {"op": "update_theme", "changes": {"radius": "sm"}},
        ],
    }
    _add_example(
        examples,
        ctx,
        tier="T2",
        active_context={"selected_rune_id": f"nav_{ev_id}s"},
        request=f"Rename nav_{ev_id}s label to 'Priority Alerts', mute block_{ids['chart1']}, and set radius to sm.",
        diff=diff_nav,
    )

    diff_brand = {
        "summary": "Set brand title, hide sidebar, and relabel header surface",
        "ops": [
            {
                "op": "update_navigation",
                "brandTitle": f"{dom['name']} HQ",
                "sidebarVisible": False,
            },
            {
                "op": "update_surface",
                "targetRuneId": "shell_header",
                "changes": {"label": f"{dom['name']} Console", "emphasis": "normal"},
            },
        ],
    }
    _add_example(
        examples,
        ctx,
        tier="T2",
        active_context={"selected_rune_id": "shell_header"},
        request=f"Set the sidebar brand title to '{dom['name']} HQ', hide the sidebar, and rename the header surface label to '{dom['name']} Console'.",
        diff=diff_brand,
    )

    contextual = [
        (
            f"block_{ids['alarm_table']}",
            "Hide this panel.",
            {
                "summary": f"Hide selected panel block_{ids['alarm_table']}",
                "ops": [
                    {
                        "op": "update_surface",
                        "targetRuneId": f"block_{ids['alarm_table']}",
                        "changes": {"hidden": True},
                    }
                ],
            },
        ),
        (
            f"block_{ids['kpi']}",
            "Highlight what I selected.",
            {
                "summary": f"Highlight selected panel block_{ids['kpi']}",
                "ops": [
                    {
                        "op": "update_surface",
                        "targetRuneId": f"block_{ids['kpi']}",
                        "changes": {"emphasis": "highlight"},
                    }
                ],
            },
        ),
        (
            f"block_{ids['chart1']}",
            "Tone down the panel I selected.",
            {
                "summary": f"Mute selected panel block_{ids['chart1']}",
                "ops": [
                    {
                        "op": "update_surface",
                        "targetRuneId": f"block_{ids['chart1']}",
                        "changes": {"emphasis": "muted"},
                    }
                ],
            },
        ),
        (
            "nav_overview",
            "Hide the sidebar item I selected.",
            {
                "summary": "Hide selected nav item nav_overview",
                "ops": [
                    {
                        "op": "update_surface",
                        "targetRuneId": "nav_overview",
                        "changes": {"hidden": True},
                    }
                ],
            },
        ),
    ]
    for selected_rune_id, request, diff in contextual:
        _add_example(
            examples,
            ctx,
            tier="T2",
            active_context={"selected_rune_id": selected_rune_id},
            request=request,
            diff=diff,
        )


def _t3_examples(examples: list[dict[str, Any]], ctx: dict[str, Any]) -> None:
    asset_id, asset_label = ctx["asset_id"], ctx["asset_label"]
    ev_id, ev_label = ctx["ev_id"], ctx["ev_label"]
    next_y = ctx["next_y"]

    diff_audit = {
        "summary": f"Add audit_check entity linked to {asset_id} with table and nav item",
        "ops": [
            {
                "op": "add_entity",
                "entity": {
                    "id": "audit_check",
                    "label": "Audit Check",
                    "fields": [
                        {
                            "id": "auditor",
                            "label": "Auditor",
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
                            "id": "passed",
                            "label": "Passed",
                            "type": "boolean",
                            "defaultValue": False,
                        },
                    ],
                },
            },
            {
                "op": "add_relation",
                "relation": {
                    "id": f"audit_{asset_id}",
                    "fromEntity": "audit_check",
                    "fromField": f"{asset_id}_id",
                    "toEntity": asset_id,
                    "cardinality": "many_to_one",
                    "label": "checks",
                },
            },
            {
                "op": "add_dashboard_block",
                "block": {
                    "id": "audits_table",
                    "type": "entity_table",
                    "title": "Audits",
                    "entityId": "audit_check",
                    "position": {"x": 0, "y": next_y, "w": 12, "h": 4},
                    "config": {},
                },
            },
            {
                "op": "update_navigation",
                "addItems": [
                    {
                        "id": "audits",
                        "label": "Audits",
                        "icon": "check",
                        "targetType": "entity",
                        "entityId": "audit_check",
                    }
                ],
            },
        ],
    }
    for request in [
        f"Add an audit_check entity (auditor string required, {asset_id}_id reference required, passed boolean default false) linked to {asset_id}, show its table full-width at y={next_y}, and add an Audits nav item.",
        f"Create an Audit Check module tied to {asset_label} (required auditor, {asset_id}_id reference, boolean passed=false), display its full-width table at x=0,y={next_y}, and wire an Audits tab into the sidebar.",
    ]:
        _add_example(examples, ctx, tier="T3", request=request, diff=diff_audit)

    diff_shift = {
        "summary": f"Add shift_log entity linked to {ev_id} with table and nav item",
        "ops": [
            {
                "op": "add_entity",
                "entity": {
                    "id": "shift_log",
                    "label": "Shift Log",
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
                        {"id": "logged_by", "label": "Logged By", "type": "string"},
                        {
                            "id": "verified",
                            "label": "Verified",
                            "type": "boolean",
                            "defaultValue": False,
                        },
                    ],
                },
            },
            {
                "op": "add_relation",
                "relation": {
                    "id": f"shift_{ev_id}",
                    "fromEntity": "shift_log",
                    "fromField": f"{ev_id}_id",
                    "toEntity": ev_id,
                    "cardinality": "many_to_one",
                    "label": "logs",
                },
            },
            {
                "op": "add_dashboard_block",
                "block": {
                    "id": "shift_logs_table",
                    "type": "entity_table",
                    "title": "Shift Logs",
                    "entityId": "shift_log",
                    "position": {"x": 0, "y": next_y, "w": 12, "h": 4},
                    "config": {},
                },
            },
            {
                "op": "update_navigation",
                "addItems": [
                    {
                        "id": "shift_logs",
                        "label": "Shift Logs",
                        "icon": "clipboard",
                        "targetType": "entity",
                        "entityId": "shift_log",
                    }
                ],
            },
        ],
    }
    for request in [
        f"Create a shift_log entity (title required, {ev_id}_id reference required, logged_by string, verified boolean default false) linked to {ev_id}, add its 12-col table at y={next_y}, and add a Shift Logs nav item.",
        f"add a shift handover log tied to {ev_label}s: shift_log with title!, {ev_id}_id!, logged_by, verified=false; full-width table at x=0,y={next_y}; sidebar tab Shift Logs",
    ]:
        _add_example(examples, ctx, tier="T3", request=request, diff=diff_shift)


def _t4_examples(examples: list[dict[str, Any]], ctx: dict[str, Any]) -> None:
    asset_id, asset_label = ctx["asset_id"], ctx["asset_label"]
    ev_id, ev_label = ctx["ev_id"], ctx["ev_label"]
    next_y = ctx["next_y"]

    diff_guard = {
        "summary": f"Add required owner field with default 'ops' on {ev_id} and require note on close_{ev_id}",
        "ops": [
            {
                "op": "add_field",
                "entityId": ev_id,
                "field": {
                    "id": "owner",
                    "label": "Owner",
                    "type": "string",
                    "required": True,
                    "defaultValue": "ops",
                },
            },
            {
                "op": "add_guard",
                "actionId": f"close_{ev_id}",
                "guard": {
                    "type": "require_non_empty",
                    "field": "note",
                    "errorMessage": f"Closing note is required for {ev_label}",
                },
            },
        ],
    }
    for request in [
        f"Add a required string field owner to {ev_id} with defaultValue 'ops' so existing records stay valid, and enforce require_non_empty on note when running close_{ev_id}.",
        f"Require an owner field (default 'ops') on {ev_id} without breaking existing rows, and block close_{ev_id} unless note is filled.",
    ]:
        _add_example(examples, ctx, tier="T4", request=request, diff=diff_guard)

    diff_cap = {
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
                        {
                            "type": "forbid_when",
                            "field": "status",
                            "equals": "offline",
                            "errorMessage": f"Offline {asset_label} cannot change capacity",
                        },
                        {
                            "type": "numeric_compare",
                            "field": "capacity_pct",
                            "operator": "gte",
                            "value": 0,
                            "errorMessage": "Capacity must be >= 0",
                        },
                        {
                            "type": "numeric_compare",
                            "field": "capacity_pct",
                            "operator": "lte",
                            "value": 100,
                            "errorMessage": "Capacity must be <= 100",
                        },
                    ],
                },
            },
            {
                "op": "add_dashboard_block",
                "block": {
                    "id": "set_capacity_form",
                    "type": "action_form",
                    "title": "Set Capacity",
                    "entityId": asset_id,
                    "position": {"x": 0, "y": next_y, "w": 6, "h": 4},
                    "config": {"actionId": "set_capacity"},
                },
            },
        ],
    }
    for request in [
        f"Add a set_capacity update action on {asset_id} forbidding offline status and requiring capacity_pct between 0 and 100, and add a 6-col action_form at x=0,y={next_y},w=6,h=4.",
        f"Let operators run set_capacity on {asset_id} (0..100% bounds, blocked if status is offline) and put a 6-column form at x=0,y={next_y}.",
    ]:
        _add_example(examples, ctx, tier="T4", request=request, diff=diff_cap)

    diff_crew = {
        "summary": f"Add required crew field with default on {asset_id} and guarded assign_crew action",
        "ops": [
            {
                "op": "add_field",
                "entityId": asset_id,
                "field": {
                    "id": "crew",
                    "label": "Crew",
                    "type": "string",
                    "required": True,
                    "defaultValue": "unassigned",
                },
            },
            {
                "op": "add_action",
                "action": {
                    "id": "assign_crew",
                    "entityId": asset_id,
                    "label": "Assign crew",
                    "mutationType": "update",
                    "guards": [
                        {
                            "type": "forbid_when",
                            "field": "status",
                            "equals": "offline",
                            "errorMessage": f"Offline {asset_label} cannot be reassigned",
                        },
                        {
                            "type": "require_non_empty",
                            "field": "crew",
                            "errorMessage": "Crew must not be empty",
                        },
                    ],
                },
            },
        ],
    }
    _add_example(
        examples,
        ctx,
        tier="T4",
        request=f"Add required string field crew on {asset_id} with defaultValue 'unassigned' (existing rows must stay valid) and add an assign_crew update action blocked when status is offline or crew is empty.",
        diff=diff_crew,
    )


def _module_ops(ctx: dict[str, Any], suffix: str = "") -> list[dict[str, Any]]:
    ev_id, ev_label = ctx["ev_id"], ctx["ev_label"]
    mod_id = f"{ctx['mod_id']}{suffix}"
    mod_label = ctx["mod_label"]
    guard_field = ctx["guard_field"]
    close_action_id = ctx["close_action_id"] if not suffix else f"close_{mod_id}"
    create_action_id = f"create_{mod_id}"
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
                    "id": ctx["nav_slug"]
                    if not suffix
                    else f"{ctx['nav_slug']}{suffix}",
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


def _t5_examples(
    examples: list[dict[str, Any]], ctx: dict[str, Any], rng: random.Random
) -> None:
    dom = ctx["dom"]
    ev_id, ev_label = ctx["ev_id"], ctx["ev_label"]
    mod_id, mod_label = ctx["mod_id"], ctx["mod_label"]
    guard_field, close_action_id = ctx["guard_field"], ctx["close_action_id"]
    next_y = ctx["next_y"]
    ops_full = _module_ops(ctx)
    diff_full = {
        "summary": f"Add {mod_label} module linked to {ev_label} with {guard_field} close guard, canvas blocks, and nav item",
        "ops": ops_full,
    }
    for request in [
        (
            f"Add a {mod_id} entity (title required, {ev_id}_id reference required, status enum open/in_progress/closed default open, "
            f"{guard_field} string) linked to {ev_id}, add create_{mod_id} and {close_action_id} guarded by require_non_empty on {guard_field}, "
            f"place its table at x=0,y={next_y},w=7,h=4 and create form at x=7,y={next_y},w=5,h=4, and add a {mod_label}s nav item with open badge."
        ),
        (
            f"Evolve the app from this {ev_label}: build a {mod_label} ({mod_id}) workflow linked to {ev_id} with create_{mod_id} and {close_action_id} "
            f"(must have non-empty {guard_field} before closing), put the table + new-item form side-by-side at y={next_y}, and add {mod_label}s with an open count badge to the side nav."
        ),
    ]:
        _add_example(
            examples,
            ctx,
            tier="T5",
            active_context={
                "selected_entity": ev_id,
                "selected_record_id": f"{ev_id}-1",
            },
            request=request,
            diff=diff_full,
        )

    accents = LIGHT_ACCENTS if ctx["theme_mode"] == "light" else DARK_ACCENTS
    hex_color, color_name = rng.choice(accents)
    density = "compact" if rng.random() < 0.5 else "comfortable"
    ops_multi = _module_ops(ctx, "_ext")
    ops_multi.extend(
        [
            {
                "op": "update_theme",
                "changes": {"accent": hex_color, "density": density},
            },
            {
                "op": "update_surface",
                "targetRuneId": f"block_{ctx['ids']['alarm_table']}",
                "changes": {"emphasis": "highlight"},
            },
        ]
    )
    diff_multi = {
        "summary": f"Add extended {mod_label} module, switch accent to {color_name}, and highlight active {ev_label}s",
        "ops": ops_multi,
    }
    _add_example(
        examples,
        ctx,
        tier="T5",
        active_context={"selected_entity": ev_id, "selected_record_id": f"{ev_id}-1"},
        request=(
            f"Build an extended {mod_label} workflow ({mod_id}_ext) linked to {ev_id} with create_{mod_id}_ext and close_{mod_id}_ext "
            f"(guarded by require_non_empty {guard_field}), show its 7-col table and 5-col create form at y={next_y}, add a nav item, "
            f"switch the theme accent to {hex_color} ({color_name}) with {density} density, and highlight block_{ctx['ids']['alarm_table']}."
        ),
        diff=diff_multi,
    )

    ops_ten = _module_ops(ctx, "_qa")
    ops_ten.extend(
        [
            {"op": "update_navigation", "brandTitle": f"{dom['name']} QA"},
            {
                "op": "update_surface",
                "targetRuneId": f"block_{ctx['ids']['alarm_table']}",
                "changes": {"emphasis": "highlight"},
            },
            {
                "op": "update_surface",
                "targetRuneId": "shell_header",
                "changes": {"emphasis": "highlight"},
            },
        ]
    )
    diff_ten = {
        "summary": f"Add QA {mod_label} module, rename brand, and highlight active table plus header",
        "ops": ops_ten,
    }
    _add_example(
        examples,
        ctx,
        tier="T5",
        active_context={"selected_entity": ev_id, "selected_record_id": f"{ev_id}-1"},
        request=(
            f"Add a QA {mod_label} module ({mod_id}_qa) with relation to {ev_id}, create and close actions (close requires non-empty {guard_field}), "
            f"a 7x4 table and 5x4 form at y={next_y}, a sidebar item, set brand title to '{dom['name']} QA', and highlight both "
            f"block_{ctx['ids']['alarm_table']} and shell_header."
        ),
        diff=diff_ten,
    )


def _t6_examples(examples: list[dict[str, Any]], ctx: dict[str, Any]) -> None:
    m0, m2 = ctx["m0"], ctx["m2"]
    units = ctx["units"]
    thresholds = ctx["thresholds"]
    asset_id, asset_label = ctx["asset_id"], ctx["asset_label"]
    ev_label = ctx["ev_label"]
    ids = ctx["ids"]
    next_y = ctx["next_y"]
    summaries = _standard_metrics(ctx)

    diff_discover = {
        "summary": f"Wire unplotted {m2} chart and degraded {asset_label} counter side-by-side at y={next_y}",
        "ops": [
            {
                "op": "add_dashboard_block",
                "block": {
                    "id": f"{m2}_live_chart",
                    "type": "timeseries",
                    "title": m2.replace("_", " ").title(),
                    "metricKey": m2,
                    "position": {"x": 0, "y": next_y, "w": 8, "h": 4},
                    "config": {"unit": units[m2], "threshold": thresholds[m2]},
                },
            },
            {
                "op": "add_dashboard_block",
                "block": {
                    "id": f"degraded_{asset_id}_kpi",
                    "type": "kpi",
                    "title": f"Degraded {asset_label}s",
                    "entityId": asset_id,
                    "position": {"x": 8, "y": next_y, "w": 4, "h": 4},
                    "config": {"aggregate": "count", "where": {"status": "degraded"}},
                },
            },
        ],
    }
    for request in [
        f"Plot the remaining telemetry metric that isn't charted yet in an 8-col chart at x=0,y={next_y}, and put a 4-col counter next to it at x=8 showing how many {asset_label.lower()}s are degraded.",
        f"we're missing a trend chart for our third live sensor metric, add it at the bottom (8 cols) beside a KPI counting degraded {asset_label.lower()}s (4 cols)",
    ]:
        _add_example(
            examples,
            ctx,
            tier="T6",
            request=request,
            diff=diff_discover,
            metric_summaries=summaries,
        )

    diff_highlight = {
        "summary": f"Highlight the {ev_label}s panel and emphasize open {ev_label}s KPI",
        "ops": [
            {
                "op": "update_surface",
                "targetRuneId": f"block_{ids['alarm_table']}",
                "changes": {"emphasis": "highlight"},
            },
            {
                "op": "update_surface",
                "targetRuneId": f"block_{ids['kpi']}",
                "changes": {"emphasis": "highlight"},
            },
        ],
    }
    _add_example(
        examples,
        ctx,
        tier="T6",
        request=f"Highlight whichever table shows active {ev_label.lower()}s and also emphasize the counter card tracking open ones.",
        diff=diff_highlight,
        metric_summaries=summaries,
    )

    diff_breach = {
        "summary": f"Add latest {m0} KPI for breaching metric and highlight its chart",
        "ops": [
            {
                "op": "add_dashboard_block",
                "block": {
                    "id": f"{m0}_breach_kpi",
                    "type": "kpi",
                    "title": f"{m0.replace('_', ' ').title()} Breach",
                    "metricKey": m0,
                    "position": {"x": 8, "y": next_y, "w": 4, "h": 2},
                    "config": {"aggregate": "latest", "unit": units[m0]},
                },
            },
            {
                "op": "update_surface",
                "targetRuneId": f"block_{ids['chart0']}",
                "changes": {"emphasis": "highlight"},
            },
        ],
    }
    _add_example(
        examples,
        ctx,
        tier="T6",
        request=(
            f"One of the live metrics is in BREACH right now. Add a 4-col latest KPI for that metric at x=8,y={next_y},w=4,h=2 "
            f"and highlight its existing chart."
        ),
        diff=diff_breach,
        metric_summaries=summaries,
    )


def generate_examples(seed: int = 42) -> list[dict[str, Any]]:
    rng = random.Random(seed)
    examples: list[dict[str, Any]] = []

    for domain_index, dom in enumerate(TRAIN_DOMAINS):
        for theme_index, theme_mode in enumerate(("light", "dark")):
            for topology_index, topology in enumerate(TOPOLOGIES):
                palette_index = (domain_index + topology_index + theme_index) % 4
                graph, records = _make_base_graph(
                    dom, theme_mode, palette_index, topology
                )
                ctx = _group_context(dom, theme_mode, palette_index, topology)
                ctx["graph"] = graph
                ctx["records"] = records
                summaries = _standard_metrics(ctx)
                group_start = len(examples)
                _t1_examples(examples, ctx)
                _t2_examples(examples, ctx, rng)
                _t3_examples(examples, ctx)
                _t4_examples(examples, ctx)
                _t5_examples(examples, ctx, rng)
                _t6_examples(examples, ctx)
                for index in range(group_start, len(examples)):
                    if "metric_summaries" not in examples[index]:
                        examples[index]["metric_summaries"] = summaries
                group_index = domain_index * 6 + theme_index * 3 + topology_index
                fallback_offsets = {group_index % 18, (group_index + 7) % 18}
                for offset in fallback_offsets:
                    examples[group_start + offset]["metric_summaries"] = []
    return examples


def generate_rlvr_examples() -> list[dict[str, Any]]:
    examples: list[dict[str, Any]] = []

    for domain_index, dom in enumerate(TRAIN_DOMAINS):
        for variant_index in range(16):
            category = variant_index % 4
            variant = variant_index // 4
            theme_mode = "light" if (variant_index + domain_index) % 2 == 0 else "dark"
            topology = TOPOLOGIES[(domain_index + variant_index) % len(TOPOLOGIES)]
            palette_index = (domain_index + variant_index + 1) % 4
            graph, records = _make_base_graph(dom, theme_mode, palette_index, topology)
            ctx = _group_context(dom, theme_mode, palette_index, topology)
            ctx["graph"] = graph
            ctx["records"] = records
            summaries = _standard_metrics(ctx)
            asset_id, asset_label = ctx["asset_id"], ctx["asset_label"]
            ev_id, ev_label = ctx["ev_id"], ctx["ev_label"]
            m0, m1, m2 = ctx["m0"], ctx["m1"], ctx["m2"]
            units, thresholds = ctx["units"], ctx["thresholds"]
            ids, positions, next_y = ctx["ids"], ctx["positions"], ctx["next_y"]
            tier = ""
            request = ""
            diff: dict[str, Any] = {}
            active_context: dict[str, Any] | None = None

            if category == 0:
                tier = "T4"
                if variant == 0:
                    request = (
                        f"Add a required string field review_owner with default 'qa' to {ev_id} and add an update action escalate_{ev_id} "
                        f"on {ev_id} that forbids closed status and requires non-empty review_owner."
                    )
                    diff = {
                        "summary": f"Add review_owner field and guarded escalate_{ev_id} action",
                        "ops": [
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
                        ],
                    }
                elif variant == 1:
                    request = (
                        f"Add required number field priority_score (default 5) on {asset_id} and add an update action score_{asset_id} "
                        f"that bounds priority_score between 0 and 100."
                    )
                    diff = {
                        "summary": f"Add priority_score field and bounded score_{asset_id} action",
                        "ops": [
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
                                    "label": "Score asset",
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
                        ],
                    }
                elif variant == 2:
                    request = (
                        f"Add a required datetime field last_audit with default '2026-01-01T00:00:00Z' to {ev_id} and add a transition action "
                        f"ack_{ev_id} setting status to acked, blocked when already closed."
                    )
                    diff = {
                        "summary": f"Add last_audit field and guarded ack_{ev_id} transition",
                        "ops": [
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
                                    ],
                                },
                            },
                        ],
                    }
                else:
                    request = f"Add required enum field tier_tag (tier1|tier2|tier3, default tier2) to {asset_id} and require non-empty note on close_{ev_id}."
                    diff = {
                        "summary": f"Add tier_tag enum field and require note on close_{ev_id}",
                        "ops": [
                            {
                                "op": "add_field",
                                "entityId": asset_id,
                                "field": {
                                    "id": "tier_tag",
                                    "label": "Tier Tag",
                                    "type": "enum",
                                    "required": True,
                                    "defaultValue": "tier2",
                                    "enumValues": ["tier1", "tier2", "tier3"],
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
                        ],
                    }
            elif category == 1:
                tier = "T5"
                suffix = f"_v{variant}"
                ops = _module_ops(ctx, suffix)
                accents = LIGHT_ACCENTS if theme_mode == "light" else DARK_ACCENTS
                hex_color, color_name = accents[
                    (variant_index + variant) % len(accents)
                ]
                density = "compact" if variant % 2 == 0 else "comfortable"
                ops.append(
                    {
                        "op": "update_theme",
                        "changes": {"accent": hex_color, "density": density},
                    }
                )
                if variant == 0:
                    ops.append(
                        {
                            "op": "update_surface",
                            "targetRuneId": f"block_{ids['alarm_table']}",
                            "changes": {"emphasis": "highlight"},
                        }
                    )
                elif variant == 1:
                    ops.append(
                        {
                            "op": "update_surface",
                            "targetRuneId": "shell_header",
                            "changes": {"emphasis": "highlight"},
                        }
                    )
                elif variant == 2:
                    ops.append(
                        {
                            "op": "update_surface",
                            "targetRuneId": f"block_{ids['kpi']}",
                            "changes": {"emphasis": "highlight"},
                        }
                    )
                else:
                    ops.append(
                        {
                            "op": "update_surface",
                            "targetRuneId": f"block_{ids['chart1']}",
                            "changes": {"emphasis": "muted"},
                        }
                    )
                    ops.append(
                        {
                            "op": "update_surface",
                            "targetRuneId": f"block_{ids['chart0']}",
                            "changes": {"emphasis": "highlight"},
                        }
                    )
                mod_id = f"{ctx['mod_id']}{suffix}"
                mod_label = ctx["mod_label"]
                guard_field = ctx["guard_field"]
                request = (
                    f"Add a full {mod_label} module ({mod_id}) linked to {ev_id} with create_{mod_id} and close_{mod_id} "
                    f"(close requires non-empty {guard_field}), table 7x4 and form 5x4 at y={next_y}, a sidebar item, "
                    f"switch the accent to {hex_color} ({color_name}) with {density} density, and adjust the highlighted surfaces described by the task."
                )
                if variant == 3:
                    request = (
                        f"Add a full {mod_label} module ({mod_id}) linked to {ev_id} with create_{mod_id} and close_{mod_id} "
                        f"(close requires non-empty {guard_field}), table 7x4 and form 5x4 at y={next_y}, a sidebar item, "
                        f"switch the accent to {hex_color} ({color_name}) with {density} density, mute the {m1} chart and highlight the {m0} chart."
                    )
                elif variant == 1:
                    request = (
                        f"Add a full {mod_label} module ({mod_id}) linked to {ev_id} with create_{mod_id} and close_{mod_id} "
                        f"(close requires non-empty {guard_field}), table 7x4 and form 5x4 at y={next_y}, a sidebar item, "
                        f"switch the accent to {hex_color} ({color_name}) with {density} density, and highlight shell_header."
                    )
                elif variant == 2:
                    request = (
                        f"Add a full {mod_label} module ({mod_id}) linked to {ev_id} with create_{mod_id} and close_{mod_id} "
                        f"(close requires non-empty {guard_field}), table 7x4 and form 5x4 at y={next_y}, a sidebar item, "
                        f"switch the accent to {hex_color} ({color_name}) with {density} density, and highlight the open {ev_label}s KPI."
                    )
                else:
                    request = (
                        f"Add a full {mod_label} module ({mod_id}) linked to {ev_id} with create_{mod_id} and close_{mod_id} "
                        f"(close requires non-empty {guard_field}), table 7x4 and form 5x4 at y={next_y}, a sidebar item, "
                        f"switch the accent to {hex_color} ({color_name}) with {density} density, and highlight the active {ev_label}s table."
                    )
                diff = {
                    "summary": f"Add {mod_label} module {mod_id} with theme and surface updates",
                    "ops": ops,
                }
                active_context = {
                    "selected_entity": ev_id,
                    "selected_record_id": f"{ev_id}-1",
                }
            elif category == 2:
                tier = "T6"
                if variant == 0:
                    request = (
                        f"One live metric is in BREACH and the third sensor metric has no chart yet. Add a 6-col latest KPI for the breaching metric "
                        f"at x=0,y={next_y},w=6,h=4 and a 6-col timeseries chart for the unplotted metric at x=6,y={next_y},w=6,h=4."
                    )
                    diff = {
                        "summary": f"Wire breaching {m0} KPI and unplotted {m2} chart at y={next_y}",
                        "ops": [
                            {
                                "op": "add_dashboard_block",
                                "block": {
                                    "id": f"{m0}_breach_kpi",
                                    "type": "kpi",
                                    "title": f"{m0.replace('_', ' ').title()} Breach",
                                    "metricKey": m0,
                                    "position": {"x": 0, "y": next_y, "w": 6, "h": 4},
                                    "config": {
                                        "aggregate": "latest",
                                        "unit": units[m0],
                                    },
                                },
                            },
                            {
                                "op": "add_dashboard_block",
                                "block": {
                                    "id": f"{m2}_live_chart",
                                    "type": "timeseries",
                                    "title": m2.replace("_", " ").title(),
                                    "metricKey": m2,
                                    "position": {"x": 6, "y": next_y, "w": 6, "h": 4},
                                    "config": {
                                        "unit": units[m2],
                                        "threshold": thresholds[m2],
                                    },
                                },
                            },
                        ],
                    }
                elif variant == 1:
                    request = f"Add the missing third-metric trend chart (8 cols at x=0,y={next_y}) and a 4-col KPI at x=8 counting degraded {asset_label.lower()}s."
                    diff = {
                        "summary": f"Add unplotted {m2} chart and degraded {asset_label} KPI at y={next_y}",
                        "ops": [
                            {
                                "op": "add_dashboard_block",
                                "block": {
                                    "id": f"{m2}_live_chart",
                                    "type": "timeseries",
                                    "title": m2.replace("_", " ").title(),
                                    "metricKey": m2,
                                    "position": {"x": 0, "y": next_y, "w": 8, "h": 4},
                                    "config": {
                                        "unit": units[m2],
                                        "threshold": thresholds[m2],
                                    },
                                },
                            },
                            {
                                "op": "add_dashboard_block",
                                "block": {
                                    "id": f"degraded_{asset_id}_kpi",
                                    "type": "kpi",
                                    "title": f"Degraded {asset_label}s",
                                    "entityId": asset_id,
                                    "position": {"x": 8, "y": next_y, "w": 4, "h": 4},
                                    "config": {
                                        "aggregate": "count",
                                        "where": {"status": "degraded"},
                                    },
                                },
                            },
                        ],
                    }
                elif variant == 2:
                    request = "One live metric is in BREACH right now. Hide the chart panel for that breaching metric."
                    diff = {
                        "summary": f"Hide breaching {m0} chart",
                        "ops": [
                            {
                                "op": "update_surface",
                                "targetRuneId": f"block_{ids['chart0']}",
                                "changes": {"hidden": True},
                            }
                        ],
                    }
                else:
                    request = f"Highlight the active {ev_label.lower()}s table and the open {ev_label.lower()}s counter, and hide the Overview nav item."
                    diff = {
                        "summary": "Highlight event panels and hide overview nav item",
                        "ops": [
                            {
                                "op": "update_surface",
                                "targetRuneId": f"block_{ids['alarm_table']}",
                                "changes": {"emphasis": "highlight"},
                            },
                            {
                                "op": "update_surface",
                                "targetRuneId": f"block_{ids['kpi']}",
                                "changes": {"emphasis": "highlight"},
                            },
                            {
                                "op": "update_surface",
                                "targetRuneId": "nav_overview",
                                "changes": {"hidden": True},
                            },
                        ],
                    }
                active_context = {"selected_rune_id": f"block_{ids['alarm_table']}"}
            else:
                tier = "collision"
                if variant == 0:
                    request = (
                        f"Add a full-width {m2} timeseries chart ({units[m2]}, threshold {thresholds[m2]}) below every existing block "
                        f"without overlapping any block."
                    )
                    diff = {
                        "summary": f"Add {m2} full-width chart at next free row y={next_y}",
                        "ops": [
                            {
                                "op": "add_dashboard_block",
                                "block": {
                                    "id": f"{m2}_chart",
                                    "type": "timeseries",
                                    "title": m2.replace("_", " ").title(),
                                    "metricKey": m2,
                                    "position": {"x": 0, "y": next_y, "w": 12, "h": 4},
                                    "config": {
                                        "unit": units[m2],
                                        "threshold": thresholds[m2],
                                    },
                                },
                            }
                        ],
                    }
                elif variant == 1:
                    request = f"Swap {ids['chart0']} and {ids['chart1']} positions without creating any overlap."
                    diff = {
                        "summary": f"Swap {ids['chart0']} and {ids['chart1']} positions",
                        "ops": [
                            {
                                "op": "update_dashboard_block",
                                "blockId": ids["chart0"],
                                "changes": {
                                    "position": copy.deepcopy(positions[ids["chart1"]])
                                },
                            },
                            {
                                "op": "update_dashboard_block",
                                "blockId": ids["chart1"],
                                "changes": {
                                    "position": copy.deepcopy(positions[ids["chart0"]])
                                },
                            },
                        ],
                    }
                elif variant == 2:
                    chart0 = positions[ids["chart0"]]
                    request = f"Replace {ids['chart1']} with a widened {ids['chart0']} (8 cols) and a 4-col latest {m2} KPI on the same row at y={chart0['y']}."
                    diff = {
                        "summary": f"Replace {ids['chart1']} with widened {ids['chart0']} and {m2} KPI",
                        "ops": [
                            {"op": "remove_dashboard_block", "blockId": ids["chart1"]},
                            {
                                "op": "update_dashboard_block",
                                "blockId": ids["chart0"],
                                "changes": {
                                    "position": {
                                        "x": 0,
                                        "y": chart0["y"],
                                        "w": 8,
                                        "h": chart0["h"],
                                    }
                                },
                            },
                            {
                                "op": "add_dashboard_block",
                                "block": {
                                    "id": f"{m2}_kpi",
                                    "type": "kpi",
                                    "title": m2.replace("_", " ").title(),
                                    "metricKey": m2,
                                    "position": {
                                        "x": 8,
                                        "y": chart0["y"],
                                        "w": 4,
                                        "h": chart0["h"],
                                    },
                                    "config": {
                                        "aggregate": "latest",
                                        "unit": units[m2],
                                    },
                                },
                            },
                        ],
                    }
                else:
                    request = f"Move {ids['chart1']} below all blocks at x=0,y={next_y},w=6,h=4 and add a 6-col {m2} chart at x=6,y={next_y} beside it."
                    diff = {
                        "summary": f"Move {ids['chart1']} to y={next_y} and add {m2} chart beside it",
                        "ops": [
                            {
                                "op": "update_dashboard_block",
                                "blockId": ids["chart1"],
                                "changes": {
                                    "position": {"x": 0, "y": next_y, "w": 6, "h": 4}
                                },
                            },
                            {
                                "op": "add_dashboard_block",
                                "block": {
                                    "id": f"{m2}_chart",
                                    "type": "timeseries",
                                    "title": m2.replace("_", " ").title(),
                                    "metricKey": m2,
                                    "position": {"x": 6, "y": next_y, "w": 6, "h": 4},
                                    "config": {
                                        "unit": units[m2],
                                        "threshold": thresholds[m2],
                                    },
                                },
                            },
                        ],
                    }

            examples.append(
                {
                    "id": f"rlvr_{dom['id']}_{variant_index:02d}",
                    "domain": dom["id"],
                    "tier": tier,
                    "graph": graph,
                    "metrics": dom["metrics"],
                    "records": records,
                    "request": request,
                    "diff": diff,
                    "active_context": active_context,
                    "metric_summaries": summaries,
                    "max_expected_ops": len(diff["ops"]),
                }
            )
    return examples


def _verify_all(examples: list[dict[str, Any]]) -> list[Any]:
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
    with path.open("w", encoding="utf-8") as f:
        for row in rows:
            f.write(json.dumps(row, ensure_ascii=False) + "\n")


def _assert_disjoint_from_bench() -> None:
    bench_domains = {sc.domain for sc in RUNES_BENCH_SCENARIOS}
    bench_graph_ids = {sc.graph["id"] for sc in RUNES_BENCH_SCENARIOS}
    train_domains = {dom["id"] for dom in TRAIN_DOMAINS}
    train_graph_ids = {f"{dom['id']}_app" for dom in TRAIN_DOMAINS}
    overlap_domains = train_domains & bench_domains
    overlap_graphs = train_graph_ids & bench_graph_ids
    if overlap_domains or overlap_graphs:
        raise ValueError(
            f"Train/bench domain overlap: {overlap_domains} graphs: {overlap_graphs}"
        )


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Build verified SFT + RLVR datasets for Muse Glimmer 30B (LoRA rank 16)"
    )
    parser.add_argument("--out-dir", default=str(MODEL_ROOT / "dataset" / "out"))
    args = parser.parse_args()

    _assert_disjoint_from_bench()
    out_dir = Path(args.out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)

    raw_examples = generate_examples()
    batch_results = _verify_all(raw_examples)

    verified_rows: list[dict[str, Any]] = []
    failed = 0
    for idx, (ex, res) in enumerate(zip(raw_examples, batch_results)):
        if not res.ok:
            failed += 1
            print(
                f"[SKIP FAIL] {ex['domain']}/{ex['tier']}: {res.error} {res.verification}",
                file=sys.stderr,
            )
            continue

        include_dom = ex.get("include_dom_tree")
        if include_dom is None:
            include_dom = True if ex["tier"] in ("T2", "T6") else (idx % 10 != 0)
        user_prompt = format_user_prompt(
            ex["graph"],
            ex["request"],
            metrics=ex["metrics"],
            active_context=ex.get("active_context"),
            include_dom_tree=include_dom,
            metric_summaries=ex.get("metric_summaries"),
        )
        verified_rows.append(
            {
                "messages": [
                    {"role": "system", "content": SYSTEM_PROMPT},
                    {"role": "user", "content": user_prompt},
                    {
                        "role": "assistant",
                        "content": json.dumps(
                            ex["diff"], ensure_ascii=False, separators=(",", ":")
                        ),
                    },
                ],
                "meta": {"domain": ex["domain"], "tier": ex["tier"]},
            }
        )

    no_telemetry_rows = sum(
        1
        for row in verified_rows
        if "metrics_live: no telemetry" in row["messages"][1]["content"]
    )
    no_telemetry_ratio = no_telemetry_rows / max(len(verified_rows), 1)
    if not 0.01 <= no_telemetry_ratio <= 0.10:
        raise ValueError(
            f"metrics_live: no telemetry ratio {no_telemetry_ratio:.4f} "
            f"({no_telemetry_rows}/{len(verified_rows)}) outside [0.01, 0.10]"
        )
    print(
        f"Live metrics coverage: {len(verified_rows) - no_telemetry_rows}/{len(verified_rows)} "
        f"({100.0 * (1.0 - no_telemetry_ratio):.2f}%) with telemetry, "
        f"{no_telemetry_rows} ({100.0 * no_telemetry_ratio:.2f}%) no telemetry"
    )

    rng = random.Random(42)
    rng.shuffle(verified_rows)
    split_idx = max(1, int(len(verified_rows) * 0.92))
    train_rows = verified_rows[:split_idx]
    val_rows = verified_rows[split_idx:]
    _write_jsonl(
        out_dir / "sft_train.jsonl",
        [{"messages": row["messages"]} for row in train_rows],
    )
    _write_jsonl(
        out_dir / "sft_val.jsonl", [{"messages": row["messages"]} for row in val_rows]
    )

    sft_prompts = {
        json.dumps(row["messages"][1]["content"], ensure_ascii=False)
        for row in verified_rows
    }

    rlvr_raw = generate_rlvr_examples()
    rlvr_results = _verify_all(rlvr_raw)
    rlvr_rows: list[dict[str, Any]] = []
    rlvr_failed = 0
    for ex, res in zip(rlvr_raw, rlvr_results):
        if not res.ok:
            rlvr_failed += 1
            print(
                f"[RLVR FAIL] {ex['id']}: {res.error} {res.verification}",
                file=sys.stderr,
            )
            continue
        user_prompt = format_user_prompt(
            ex["graph"],
            ex["request"],
            metrics=ex["metrics"],
            active_context=ex.get("active_context"),
            include_dom_tree=True,
            metric_summaries=ex.get("metric_summaries"),
        )
        prompt_key = json.dumps(user_prompt, ensure_ascii=False)
        if prompt_key in sft_prompts:
            continue
        if len(rlvr_rows) >= RLVR_PROMPT_TARGET:
            break
        rlvr_rows.append(
            {
                "id": ex["id"],
                "domain": ex["domain"],
                "tier": ex["tier"],
                "messages": [
                    {"role": "system", "content": SYSTEM_PROMPT},
                    {"role": "user", "content": user_prompt},
                ],
                "graph": ex["graph"],
                "metrics": ex["metrics"],
                "records": ex["records"],
                "max_expected_ops": ex["max_expected_ops"],
            }
        )
    _write_jsonl(out_dir / "rlvr_prompts.jsonl", rlvr_rows)

    bench_rows: list[dict[str, Any]] = []
    for scenario in RUNES_BENCH_SCENARIOS:
        user_prompt = format_user_prompt(
            scenario.graph,
            scenario.request,
            metrics=scenario.metrics,
            active_context=scenario.active_context,
            metric_summaries=scenario.metric_summaries or None,
        )
        bench_rows.append(
            {
                "id": scenario.id,
                "domain": scenario.domain,
                "tier": scenario.tier,
                "title": scenario.title,
                "messages": [
                    {"role": "system", "content": SYSTEM_PROMPT},
                    {"role": "user", "content": user_prompt},
                ],
            }
        )
    _write_jsonl(out_dir / "eval_bench_prompts.jsonl", bench_rows)

    print(
        f"Verified SFT dataset built: {len(verified_rows)} passed, {failed} rejected -> {out_dir}"
    )
    print(f"  train: {len(train_rows)} rows | val: {len(val_rows)} rows")
    print(
        f"RLVR prompts built: {len(rlvr_rows)} written, {rlvr_failed} rejected (target {RLVR_PROMPT_TARGET})"
    )
    print(f"Bench eval prompts built: {len(bench_rows)} rows")
    return 0 if failed == 0 and rlvr_failed == 0 else 1


if __name__ == "__main__":
    raise SystemExit(main())
