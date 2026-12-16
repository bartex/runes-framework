"""runes-bench: 28 deterministic multi-domain scenarios across 4 domains and 6 tiers.

Tiers:
- T1: Spatial 12-col Canvas Placement, Resize & Reflow
- T2: Full-Shell Theme, Side Nav & Registered DOM Surface Mutations
- T3: Entities, Relations (FK) & Live Canvas Integration
- T4: Backend Guards & Action Forms
- T5: Multi-Step Full-Shell + Adversarial / Existing-Record Edge Cases
- T6: Data Discovery & Wiring (infer metric/entity/surface from snapshot + metrics_live + live_dom_tree)
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

from bench.prompts import synthesize_live_metrics
from bench.verify_bridge import AssertionFn


@dataclass
class BenchScenario:
    id: str
    domain: str
    tier: str
    title: str
    graph: dict[str, Any]
    metrics: list[str]
    request: str
    gold_diff: dict[str, Any]
    assertions: list[AssertionFn]
    records: list[dict[str, Any]] = field(default_factory=list)
    metric_summaries: list[str] = field(default_factory=list)
    active_context: dict[str, Any] | None = None
    max_expected_ops: int | None = None


def _light_theme() -> dict[str, Any]:
    return {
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


def _dark_theme() -> dict[str, Any]:
    return {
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


# ---------------------------------------------------------------------------
# 4 Base Domain Graphs (100% domain-independent engine proof)
# ---------------------------------------------------------------------------

INDUSTRIAL_GRAPH: dict[str, Any] = {
    "id": "plant_ops",
    "version": 1,
    "name": "Industrial Plant Ops",
    "domain": "industrial_plant",
    "entities": [
        {
            "id": "asset",
            "label": "Asset",
            "fields": [
                {"id": "name", "label": "Name", "type": "string", "required": True},
                {"id": "kind", "label": "Kind", "type": "enum", "required": True, "enumValues": ["turbine", "compressor", "heat_exchanger"]},
                {"id": "area", "label": "Plant area", "type": "string", "required": False},
                {"id": "status", "label": "Status", "type": "enum", "required": True, "defaultValue": "running", "enumValues": ["running", "degraded", "stopped"]},
                {"id": "load_pct", "label": "Load %", "type": "number", "required": False, "defaultValue": 80},
            ],
        },
        {
            "id": "alarm",
            "label": "Alarm",
            "fields": [
                {"id": "title", "label": "Title", "type": "string", "required": True},
                {"id": "asset_id", "label": "Asset", "type": "reference", "required": True},
                {"id": "severity", "label": "Severity", "type": "enum", "required": True, "enumValues": ["info", "warning", "critical"]},
                {"id": "metric_key", "label": "Metric", "type": "string", "required": True},
                {"id": "value", "label": "Value", "type": "number", "required": True},
                {"id": "threshold", "label": "Threshold", "type": "number", "required": True},
                {"id": "status", "label": "Status", "type": "enum", "required": True, "defaultValue": "open", "enumValues": ["open", "acknowledged", "closed"]},
                {"id": "raised_at", "label": "Raised at", "type": "datetime", "required": True},
                {"id": "note", "label": "Closing note", "type": "string", "required": False},
            ],
        },
    ],
    "relations": [
        {"id": "alarm_asset", "fromEntity": "alarm", "fromField": "asset_id", "toEntity": "asset", "cardinality": "many_to_one", "label": "raised on"}
    ],
    "actions": [
        {
            "id": "acknowledge_alarm",
            "entityId": "alarm",
            "label": "Acknowledge alarm",
            "mutationType": "transition",
            "targetField": "status",
            "targetValue": "acknowledged",
            "guards": [
                {"type": "forbid_when", "field": "status", "equals": "closed", "errorMessage": "A closed alarm cannot be acknowledged"},
            ],
        },
        {
            "id": "close_alarm",
            "entityId": "alarm",
            "label": "Close alarm",
            "mutationType": "transition",
            "targetField": "status",
            "targetValue": "closed",
            "guards": [
                {"type": "forbid_when", "field": "status", "equals": "closed", "errorMessage": "This alarm is already closed"},
                {"type": "require_non_empty", "field": "note", "errorMessage": "Add a closing note before closing the alarm"},
            ],
        },
        {
            "id": "adjust_load",
            "entityId": "asset",
            "label": "Adjust load",
            "mutationType": "update",
            "guards": [
                {"type": "forbid_when", "field": "status", "equals": "stopped", "errorMessage": "A stopped asset cannot take a new load setpoint"},
                {"type": "numeric_compare", "field": "load_pct", "operator": "gte", "value": 0, "errorMessage": "Load cannot be negative"},
                {"type": "numeric_compare", "field": "load_pct", "operator": "lte", "value": 100, "errorMessage": "Load cannot exceed 100%"},
            ],
        },
    ],
    "dashboardBlocks": [
        {"id": "temperature_trend", "type": "timeseries", "title": "Temperature", "metricKey": "temperature", "position": {"x": 0, "y": 0, "w": 6, "h": 4}, "config": {"unit": "°C", "threshold": 580}},
        {"id": "vibration_trend", "type": "timeseries", "title": "Vibration", "metricKey": "vibration", "position": {"x": 6, "y": 0, "w": 6, "h": 4}, "config": {"unit": "mm/s", "threshold": 6.5}},
        {"id": "open_alarms_kpi", "type": "kpi", "title": "Open alarms", "entityId": "alarm", "position": {"x": 0, "y": 4, "w": 3, "h": 2}, "config": {"aggregate": "count", "where": {"status": "open"}}},
        {"id": "pressure_kpi", "type": "kpi", "title": "Pressure", "metricKey": "pressure", "position": {"x": 3, "y": 4, "w": 3, "h": 2}, "config": {"aggregate": "latest", "unit": "bar"}},
        {"id": "active_alarms", "type": "alarm_table", "title": "Active alarms", "entityId": "alarm", "position": {"x": 6, "y": 4, "w": 6, "h": 5}, "config": {}},
        {"id": "asset_fleet", "type": "entity_table", "title": "Assets", "entityId": "asset", "position": {"x": 0, "y": 6, "w": 6, "h": 3}, "config": {}},
    ],
    "theme": _light_theme(),
    "navigation": {
        "brandTitle": "Plant Ops",
        "sidebarVisible": True,
        "sidebarPosition": "left",
        "items": [
            {"id": "overview", "label": "Overview", "icon": "gauge", "targetType": "dashboard"},
            {"id": "assets", "label": "Assets", "icon": "box", "targetType": "entity", "entityId": "asset"},
            {"id": "alarms", "label": "Alarms", "icon": "bell", "targetType": "entity", "entityId": "alarm", "badgeEntityId": "alarm", "badgeStatus": "open"},
        ],
    },
    "surfaces": {},
}

INDUSTRIAL_METRICS = ["pressure", "temperature", "vibration"]
INDUSTRIAL_RECORDS = [
    {"id": "asset-t1", "entityId": "asset", "data": {"name": "Turbine-T1", "kind": "turbine", "area": "Power block A", "status": "degraded", "load_pct": 92}},
    {
        "id": "alarm-0001",
        "entityId": "alarm",
        "data": {
            "title": "Turbine-T1 exhaust temperature critical",
            "asset_id": "asset-t1",
            "severity": "critical",
            "metric_key": "temperature",
            "value": 612.4,
            "threshold": 580,
            "status": "open",
            "raised_at": "2026-12-16T11:56:00.000Z",
        },
    },
]

INDUSTRIAL_LIVE_METRICS = synthesize_live_metrics(
    INDUSTRIAL_GRAPH,
    INDUSTRIAL_METRICS,
    asset_label="Turbine-T1",
    asset_count=3,
    overrides={
        "pressure": {"latest": 41.8, "asset_label": "Turbine-T1", "asset_count": 3},
        "temperature": {"latest": 612.4, "asset_label": "Turbine-T1", "asset_count": 3},
        "vibration": {"latest": 6.8, "asset_label": "Turbine-T1", "asset_count": 3},
    },
)

GPU_CLUSTER_GRAPH: dict[str, Any] = {
    "id": "gpu_cluster",
    "version": 1,
    "name": "GPU Inference Cluster",
    "domain": "gpu_cluster",
    "entities": [
        {
            "id": "node",
            "label": "GPU Node",
            "fields": [
                {"id": "hostname", "label": "Hostname", "type": "string", "required": True},
                {"id": "state", "label": "State", "type": "enum", "required": True, "defaultValue": "online", "enumValues": ["online", "draining", "offline"]},
                {"id": "gpu_util_pct", "label": "GPU Util %", "type": "number", "defaultValue": 65},
            ],
        },
        {
            "id": "alert",
            "label": "Cluster Alert",
            "fields": [
                {"id": "summary", "label": "Summary", "type": "string", "required": True},
                {"id": "node_id", "label": "Node", "type": "reference", "required": True},
                {"id": "severity", "label": "Severity", "type": "enum", "required": True, "enumValues": ["warning", "critical"]},
                {"id": "status", "label": "Status", "type": "enum", "required": True, "defaultValue": "open", "enumValues": ["open", "resolved"]},
            ],
        },
    ],
    "relations": [
        {"id": "alert_node", "fromEntity": "alert", "fromField": "node_id", "toEntity": "node", "cardinality": "many_to_one", "label": "affects"}
    ],
    "actions": [
        {
            "id": "drain_node",
            "entityId": "node",
            "label": "Drain node",
            "mutationType": "transition",
            "targetField": "state",
            "targetValue": "draining",
            "guards": [{"type": "forbid_when", "field": "state", "equals": "offline", "errorMessage": "Cannot drain an offline node"}],
        }
    ],
    "dashboardBlocks": [
        {"id": "gpu_temp_chart", "type": "timeseries", "title": "GPU Temp", "metricKey": "gpu_temp", "position": {"x": 0, "y": 0, "w": 8, "h": 4}, "config": {"unit": "C", "threshold": 82}},
        {"id": "vram_kpi", "type": "kpi", "title": "VRAM Usage", "metricKey": "vram_pct", "position": {"x": 8, "y": 0, "w": 4, "h": 2}, "config": {"aggregate": "latest", "unit": "%"}},
        {"id": "power_kpi", "type": "kpi", "title": "Power Draw", "metricKey": "power_w", "position": {"x": 8, "y": 2, "w": 4, "h": 2}, "config": {"aggregate": "latest", "unit": "W"}},
        {"id": "cluster_alerts", "type": "alarm_table", "title": "Cluster Alerts", "entityId": "alert", "position": {"x": 0, "y": 4, "w": 12, "h": 4}, "config": {}},
    ],
    "theme": _dark_theme(),
    "navigation": {
        "brandTitle": "Runes GPU Ops",
        "sidebarVisible": True,
        "sidebarPosition": "left",
        "items": [
            {"id": "overview", "label": "Overview", "icon": "cpu", "targetType": "dashboard"},
            {"id": "nodes", "label": "Nodes", "icon": "server", "targetType": "entity", "entityId": "node"},
            {"id": "alerts", "label": "Alerts", "icon": "bell", "targetType": "entity", "entityId": "alert", "badgeEntityId": "alert", "badgeStatus": "open"},
        ],
    },
    "surfaces": {},
}

GPU_METRICS = ["gpu_temp", "vram_pct", "power_w"]
GPU_RECORDS = [
    {"id": "node-h100-01", "entityId": "node", "data": {"hostname": "h100-eu-01", "state": "online", "gpu_util_pct": 94}},
]

FLEET_GRAPH: dict[str, Any] = {
    "id": "drone_fleet",
    "version": 1,
    "name": "Autonomous Drone Fleet",
    "domain": "autonomous_fleet",
    "entities": [
        {
            "id": "drone",
            "label": "Drone",
            "fields": [
                {"id": "callsign", "label": "Callsign", "type": "string", "required": True},
                {"id": "status", "label": "Status", "type": "enum", "required": True, "defaultValue": "idle", "enumValues": ["idle", "in_flight", "grounded"]},
                {"id": "battery_pct", "label": "Battery %", "type": "number", "defaultValue": 100},
            ],
        },
        {
            "id": "alert",
            "label": "Flight Alert",
            "fields": [
                {"id": "message", "label": "Message", "type": "string", "required": True},
                {"id": "drone_id", "label": "Drone", "type": "reference", "required": True},
                {"id": "status", "label": "Status", "type": "enum", "required": True, "defaultValue": "open", "enumValues": ["open", "cleared"]},
            ],
        },
    ],
    "relations": [
        {"id": "alert_drone", "fromEntity": "alert", "fromField": "drone_id", "toEntity": "drone", "cardinality": "many_to_one", "label": "triggered by"}
    ],
    "actions": [
        {
            "id": "ground_drone",
            "entityId": "drone",
            "label": "Ground drone",
            "mutationType": "transition",
            "targetField": "status",
            "targetValue": "grounded",
            "guards": [],
        }
    ],
    "dashboardBlocks": [
        {"id": "battery_chart", "type": "timeseries", "title": "Fleet Battery", "metricKey": "battery_pct", "position": {"x": 0, "y": 0, "w": 6, "h": 4}, "config": {"unit": "%"}},
        {"id": "wind_chart", "type": "timeseries", "title": "Wind Speed", "metricKey": "wind_kt", "position": {"x": 6, "y": 0, "w": 6, "h": 4}, "config": {"unit": "kt"}},
        {"id": "fleet_table", "type": "entity_table", "title": "Drones", "entityId": "drone", "position": {"x": 0, "y": 4, "w": 12, "h": 4}, "config": {}},
    ],
    "theme": _dark_theme(),
    "navigation": {
        "brandTitle": "Runes Fleet",
        "sidebarVisible": True,
        "sidebarPosition": "left",
        "items": [
            {"id": "overview", "label": "Overview", "icon": "map", "targetType": "dashboard"},
            {"id": "drones", "label": "Drones", "icon": "send", "targetType": "entity", "entityId": "drone"},
        ],
    },
    "surfaces": {},
}

FLEET_METRICS = ["battery_pct", "wind_kt", "payload_kg"]
FLEET_RECORDS = [
    {"id": "drn-01", "entityId": "drone", "data": {"callsign": "FALCON-1", "status": "in_flight", "battery_pct": 42}},
]

SAAS_GRAPH: dict[str, Any] = {
    "id": "saas_ops",
    "version": 1,
    "name": "SaaS Operations",
    "domain": "saas_ops",
    "entities": [
        {
            "id": "service",
            "label": "Service",
            "fields": [
                {"id": "name", "label": "Name", "type": "string", "required": True},
                {"id": "tier", "label": "Tier", "type": "enum", "required": True, "enumValues": ["tier1", "tier2"]},
                {"id": "status", "label": "Status", "type": "enum", "required": True, "defaultValue": "healthy", "enumValues": ["healthy", "degraded", "outage"]},
            ],
        },
        {
            "id": "incident",
            "label": "Incident",
            "fields": [
                {"id": "title", "label": "Title", "type": "string", "required": True},
                {"id": "service_id", "label": "Service", "type": "reference", "required": True},
                {"id": "status", "label": "Status", "type": "enum", "required": True, "defaultValue": "open", "enumValues": ["open", "mitigated", "closed"]},
                {"id": "postmortem_url", "label": "Postmortem URL", "type": "string"},
            ],
        },
    ],
    "relations": [
        {"id": "incident_service", "fromEntity": "incident", "fromField": "service_id", "toEntity": "service", "cardinality": "many_to_one", "label": "impacts"}
    ],
    "actions": [
        {
            "id": "close_incident",
            "entityId": "incident",
            "label": "Close incident",
            "mutationType": "transition",
            "targetField": "status",
            "targetValue": "closed",
            "guards": [{"type": "forbid_when", "field": "status", "equals": "closed", "errorMessage": "Incident already closed"}],
        }
    ],
    "dashboardBlocks": [
        {"id": "latency_chart", "type": "timeseries", "title": "P99 Latency", "metricKey": "latency_p99", "position": {"x": 0, "y": 0, "w": 6, "h": 4}, "config": {"unit": "ms"}},
        {"id": "error_rate_chart", "type": "timeseries", "title": "Error Rate", "metricKey": "error_rate", "position": {"x": 6, "y": 0, "w": 6, "h": 4}, "config": {"unit": "%"}},
        {"id": "open_incidents", "type": "alarm_table", "title": "Incidents", "entityId": "incident", "position": {"x": 0, "y": 4, "w": 12, "h": 4}, "config": {}},
    ],
    "theme": _light_theme(),
    "navigation": {
        "brandTitle": "Runes SaaS Ops",
        "sidebarVisible": True,
        "sidebarPosition": "left",
        "items": [
            {"id": "overview", "label": "Overview", "icon": "activity", "targetType": "dashboard"},
            {"id": "services", "label": "Services", "icon": "layers", "targetType": "entity", "entityId": "service"},
            {"id": "incidents", "label": "Incidents", "icon": "alert", "targetType": "entity", "entityId": "incident", "badgeEntityId": "incident", "badgeStatus": "open"},
        ],
    },
    "surfaces": {},
}

SAAS_METRICS = ["latency_p99", "error_rate", "rps"]
SAAS_RECORDS = [
    {"id": "svc-api", "entityId": "service", "data": {"name": "checkout-api", "tier": "tier1", "status": "degraded"}},
]


# ---------------------------------------------------------------------------
# Deterministic Assertion Builders
# ---------------------------------------------------------------------------


def _has_entity(entity_id: str) -> AssertionFn:
    def _check(g: dict[str, Any], _: dict[str, Any]) -> tuple[bool, str]:
        ids = [e["id"] for e in g.get("entities", [])]
        return (entity_id in ids, f"Expected entity '{entity_id}' in {ids}")

    return _check


def _has_entity_field(entity_id: str, field_id: str, required: bool | None = None) -> AssertionFn:
    def _check(g: dict[str, Any], _: dict[str, Any]) -> tuple[bool, str]:
        for e in g.get("entities", []):
            if e["id"] == entity_id:
                for f in e.get("fields", []):
                    if f["id"] == field_id:
                        if required is not None and bool(f.get("required")) != required:
                            return False, f"Field '{entity_id}.{field_id}' required={f.get('required')}, expected {required}"
                        return True, "ok"
        return False, f"Expected field '{entity_id}.{field_id}'"

    return _check


def _has_relation(from_entity: str, to_entity: str) -> AssertionFn:
    def _check(g: dict[str, Any], _: dict[str, Any]) -> tuple[bool, str]:
        for r in g.get("relations", []):
            if r["fromEntity"] == from_entity and r["toEntity"] == to_entity:
                return True, "ok"
        return False, f"Expected relation {from_entity} -> {to_entity}"

    return _check


def _has_guard(entity_id: str, guard_type: str, field_id: str, target_value: Any | None = None) -> AssertionFn:
    def _check(g: dict[str, Any], _: dict[str, Any]) -> tuple[bool, str]:
        for a in g.get("actions", []):
            if a["entityId"] != entity_id:
                continue
            if target_value is not None and a.get("targetValue") != target_value:
                continue
            for grd in a.get("guards", []):
                if grd["type"] == guard_type and grd["field"] == field_id:
                    return True, "ok"
        return False, f"Expected guard {guard_type}({field_id}) on entity '{entity_id}'"

    return _check


def _has_block_type(btype: str, metric_key: str | None = None, entity_id: str | None = None) -> AssertionFn:
    def _check(g: dict[str, Any], _: dict[str, Any]) -> tuple[bool, str]:
        for b in g.get("dashboardBlocks", []):
            if b["type"] != btype:
                continue
            if metric_key is not None and b.get("metricKey") != metric_key:
                continue
            if entity_id is not None and b.get("entityId") != entity_id:
                continue
            return True, "ok"
        return False, f"Expected block type={btype} metric={metric_key} entity={entity_id}"

    return _check


def _block_removed(block_id: str) -> AssertionFn:
    def _check(g: dict[str, Any], _: dict[str, Any]) -> tuple[bool, str]:
        ids = [b["id"] for b in g.get("dashboardBlocks", [])]
        return (block_id not in ids, f"Expected block '{block_id}' to be removed")

    return _check


def _block_width(block_id: str, expected_w: int) -> AssertionFn:
    def _check(g: dict[str, Any], _: dict[str, Any]) -> tuple[bool, str]:
        for b in g.get("dashboardBlocks", []):
            if b["id"] == block_id:
                return (b["position"]["w"] == expected_w, f"Block '{block_id}' width={b['position']['w']}, expected {expected_w}")
        return False, f"Block '{block_id}' not found"

    return _check


def _blocks_same_row(b1_id: str, b2_id: str) -> AssertionFn:
    def _check(g: dict[str, Any], _: dict[str, Any]) -> tuple[bool, str]:
        by_id = {b["id"]: b for b in g.get("dashboardBlocks", [])}
        if b1_id not in by_id or b2_id not in by_id:
            return False, f"Missing block(s): {b1_id}, {b2_id}"
        y1 = by_id[b1_id]["position"]["y"]
        y2 = by_id[b2_id]["position"]["y"]
        return (y1 == y2, f"Expected '{b1_id}' (y={y1}) and '{b2_id}' (y={y2}) on same row")

    return _check


def _theme_eq(key: str, value: Any) -> AssertionFn:
    def _check(g: dict[str, Any], _: dict[str, Any]) -> tuple[bool, str]:
        actual = g.get("theme", {}).get(key)
        return (str(actual).lower() == str(value).lower(), f"theme.{key}={actual}, expected {value}")

    return _check


def _nav_prop(key: str, value: Any) -> AssertionFn:
    def _check(g: dict[str, Any], _: dict[str, Any]) -> tuple[bool, str]:
        actual = g.get("navigation", {}).get(key)
        return (actual == value, f"navigation.{key}={actual}, expected {value}")

    return _check


def _has_nav_item_for_entity(entity_id: str) -> AssertionFn:
    def _check(g: dict[str, Any], _: dict[str, Any]) -> tuple[bool, str]:
        for item in g.get("navigation", {}).get("items", []):
            if item.get("targetType") == "entity" and item.get("entityId") == entity_id:
                return True, "ok"
        return False, f"Expected navigation item targeting entity '{entity_id}'"

    return _check


def _surface_has(rune_id: str, key: str, value: Any) -> AssertionFn:
    def _check(g: dict[str, Any], _: dict[str, Any]) -> tuple[bool, str]:
        style = g.get("surfaces", {}).get(rune_id, {})
        actual = style.get(key)
        return (str(actual).lower() == str(value).lower(), f"surfaces[{rune_id}].{key}={actual}, expected {value}")

    return _check


# ---------------------------------------------------------------------------
# 24 Deterministic Benchmark Scenarios (6 per domain, covering T1..T5)
# ---------------------------------------------------------------------------

RUNES_BENCH_SCENARIOS: list[BenchScenario] = [
    # ===================== INDUSTRIAL PLANT (6) =====================
    BenchScenario(
        id="ind_t1_pressure_chart",
        domain="industrial_plant",
        tier="T1",
        title="Add pressure timeseries below existing canvas",
        graph=INDUSTRIAL_GRAPH,
        metrics=INDUSTRIAL_METRICS,
        records=INDUSTRIAL_RECORDS,
        request="Add a full-width Pressure timeseries chart (unit 'bar', threshold 45) below the current dashboard blocks without overlapping anything.",
        gold_diff={
            "summary": "Add full-width pressure timeseries chart at y=9",
            "ops": [
                {
                    "op": "add_dashboard_block",
                    "block": {
                        "id": "pressure_trend",
                        "type": "timeseries",
                        "title": "Pressure Trend",
                        "metricKey": "pressure",
                        "position": {"x": 0, "y": 9, "w": 12, "h": 4},
                        "config": {"unit": "bar", "threshold": 45},
                    },
                }
            ],
        },
        assertions=[_has_block_type("timeseries", metric_key="pressure")],
        max_expected_ops=2,
    ),
    BenchScenario(
        id="ind_t1_canvas_reflow",
        domain="industrial_plant",
        tier="T1",
        title="Canvas reflow: stack temperature full-width and remove vibration",
        graph=INDUSTRIAL_GRAPH,
        metrics=INDUSTRIAL_METRICS,
        records=INDUSTRIAL_RECORDS,
        request="Remove the vibration_trend chart and expand temperature_trend across all 12 columns of the top row.",
        gold_diff={
            "summary": "Remove vibration chart and widen temperature chart to 12 columns",
            "ops": [
                {"op": "remove_dashboard_block", "blockId": "vibration_trend"},
                {"op": "update_dashboard_block", "blockId": "temperature_trend", "changes": {"position": {"x": 0, "y": 0, "w": 12, "h": 4}}},
            ],
        },
        assertions=[_block_removed("vibration_trend"), _block_width("temperature_trend", 12)],
        max_expected_ops=2,
    ),
    BenchScenario(
        id="ind_t2_theme_and_sidebar",
        domain="industrial_plant",
        tier="T2",
        title="Re-theme accent to amber, compact density, collapse sidebar, highlight alarms block",
        graph=INDUSTRIAL_GRAPH,
        metrics=INDUSTRIAL_METRICS,
        records=INDUSTRIAL_RECORDS,
        active_context={"selected_rune_id": "block_active_alarms"},
        request="Switch theme accent to #f59e0b with compact density, set sidebarPosition to collapsed, and highlight the block_active_alarms surface.",
        gold_diff={
            "summary": "Apply amber compact theme, collapse sidebar, and highlight active alarms block",
            "ops": [
                {"op": "update_theme", "changes": {"accent": "#f59e0b", "density": "compact"}},
                {"op": "update_navigation", "sidebarPosition": "collapsed"},
                {"op": "update_surface", "targetRuneId": "block_active_alarms", "changes": {"emphasis": "highlight", "accent": "#f59e0b"}},
            ],
        },
        assertions=[
            _theme_eq("accent", "#f59e0b"),
            _theme_eq("density", "compact"),
            _nav_prop("sidebarPosition", "collapsed"),
            _surface_has("block_active_alarms", "emphasis", "highlight"),
        ],
        max_expected_ops=4,
    ),
    BenchScenario(
        id="ind_t3_inspection_entity",
        domain="industrial_plant",
        tier="T3",
        title="Add Safety Inspection entity linked to Asset with table and nav item",
        graph=INDUSTRIAL_GRAPH,
        metrics=INDUSTRIAL_METRICS,
        records=INDUSTRIAL_RECORDS,
        request="Add an inspection entity (inspector string required, asset_id reference required, passed boolean default false) linked to asset, show its table full-width below the canvas, and add an Inspections sidebar nav item.",
        gold_diff={
            "summary": "Add inspection entity linked to asset with dashboard table and sidebar item",
            "ops": [
                {
                    "op": "add_entity",
                    "entity": {
                        "id": "inspection",
                        "label": "Inspection",
                        "fields": [
                            {"id": "inspector", "label": "Inspector", "type": "string", "required": True},
                            {"id": "asset_id", "label": "Asset", "type": "reference", "required": True},
                            {"id": "passed", "label": "Passed", "type": "boolean", "defaultValue": False},
                        ],
                    },
                },
                {
                    "op": "add_relation",
                    "relation": {
                        "id": "inspection_asset",
                        "fromEntity": "inspection",
                        "fromField": "asset_id",
                        "toEntity": "asset",
                        "cardinality": "many_to_one",
                        "label": "inspects",
                    },
                },
                {
                    "op": "add_dashboard_block",
                    "block": {
                        "id": "inspections_table",
                        "type": "entity_table",
                        "title": "Inspections",
                        "entityId": "inspection",
                        "position": {"x": 0, "y": 9, "w": 12, "h": 4},
                        "config": {},
                    },
                },
                {
                    "op": "update_navigation",
                    "addItems": [{"id": "inspections", "label": "Inspections", "icon": "check", "targetType": "entity", "entityId": "inspection"}],
                },
            ],
        },
        assertions=[
            _has_entity("inspection"),
            _has_relation("inspection", "asset"),
            _has_block_type("entity_table", entity_id="inspection"),
            _has_nav_item_for_entity("inspection"),
        ],
        max_expected_ops=5,
    ),
    BenchScenario(
        id="ind_t4_required_backfill_edge",
        domain="industrial_plant",
        tier="T4",
        title="Add required shift field on existing alarm records safely with non-empty default",
        graph=INDUSTRIAL_GRAPH,
        metrics=INDUSTRIAL_METRICS,
        records=INDUSTRIAL_RECORDS,
        request="Add a required string field shift to alarm with defaultValue 'A' so existing alarms remain valid, and add a guard on close_alarm requiring shift to be non-empty.",
        gold_diff={
            "summary": "Add required shift field with default 'A' on alarm and enforce non-empty on close_alarm",
            "ops": [
                {
                    "op": "add_field",
                    "entityId": "alarm",
                    "field": {"id": "shift", "label": "Shift", "type": "string", "required": True, "defaultValue": "A"},
                },
                {
                    "op": "add_guard",
                    "actionId": "close_alarm",
                    "guard": {"type": "require_non_empty", "field": "shift", "errorMessage": "Shift is required to close alarm"},
                },
            ],
        },
        assertions=[
            _has_entity_field("alarm", "shift", required=True),
            _has_guard("alarm", "require_non_empty", "shift"),
        ],
        max_expected_ops=3,
    ),
    BenchScenario(
        id="ind_t5_hero_work_orders",
        domain="industrial_plant",
        tier="T5",
        title="Hero Flow: Work Orders linked to Alarms + root_cause close guard + canvas table + form + nav",
        graph=INDUSTRIAL_GRAPH,
        metrics=INDUSTRIAL_METRICS,
        records=INDUSTRIAL_RECORDS,
        active_context={"selected_entity": "alarm", "selected_record_id": "alarm-1"},
        request="Add a work_order entity (title required, alarm_id reference required, status enum open/in_progress/closed default open, root_cause string) linked to alarm, add open_work_order create action and close_work_order transition to closed guarded by require_non_empty on root_cause, place a full-width work_orders table and a 6-col open_work_order form below the canvas, and add a Work Orders item to the side nav with open badge.",
        gold_diff={
            "summary": "Add Work Orders module linked to alarms with root_cause close guard, canvas blocks, and side nav item",
            "ops": [
                {
                    "op": "add_entity",
                    "entity": {
                        "id": "work_order",
                        "label": "Work Order",
                        "fields": [
                            {"id": "title", "label": "Title", "type": "string", "required": True},
                            {"id": "alarm_id", "label": "Alarm", "type": "reference", "required": True},
                            {"id": "status", "label": "Status", "type": "enum", "required": True, "defaultValue": "open", "enumValues": ["open", "in_progress", "closed"]},
                            {"id": "root_cause", "label": "Root cause", "type": "string"},
                        ],
                    },
                },
                {
                    "op": "add_relation",
                    "relation": {"id": "work_order_alarm", "fromEntity": "work_order", "fromField": "alarm_id", "toEntity": "alarm", "cardinality": "many_to_one", "label": "resolves"},
                },
                {
                    "op": "add_action",
                    "action": {"id": "open_work_order", "entityId": "work_order", "label": "Open work order", "mutationType": "create"},
                },
                {
                    "op": "add_action",
                    "action": {
                        "id": "close_work_order",
                        "entityId": "work_order",
                        "label": "Close work order",
                        "mutationType": "transition",
                        "targetField": "status",
                        "targetValue": "closed",
                        "guards": [
                            {"type": "forbid_when", "field": "status", "equals": "closed", "errorMessage": "Work order already closed"},
                            {"type": "require_non_empty", "field": "root_cause", "errorMessage": "Root cause is required to close work order"},
                        ],
                    },
                },
                {
                    "op": "add_dashboard_block",
                    "block": {"id": "work_orders_table", "type": "entity_table", "title": "Work Orders", "entityId": "work_order", "position": {"x": 0, "y": 9, "w": 12, "h": 4}, "config": {}},
                },
                {
                    "op": "add_dashboard_block",
                    "block": {"id": "open_work_order_form", "type": "action_form", "title": "Open Work Order", "entityId": "work_order", "position": {"x": 0, "y": 13, "w": 6, "h": 4}, "config": {"actionId": "open_work_order"}},
                },
                {
                    "op": "update_navigation",
                    "addItems": [{"id": "work_orders", "label": "Work Orders", "icon": "wrench", "targetType": "entity", "entityId": "work_order", "badgeEntityId": "work_order", "badgeStatus": "open"}],
                },
            ],
        },
        assertions=[
            _has_entity("work_order"),
            _has_relation("work_order", "alarm"),
            _has_guard("work_order", "require_non_empty", "root_cause", target_value="closed"),
            _has_block_type("entity_table", entity_id="work_order"),
            _has_block_type("action_form", entity_id="work_order"),
            _has_nav_item_for_entity("work_order"),
        ],
        max_expected_ops=9,
    ),

    # ===================== GPU CLUSTER OPS (6) =====================
    BenchScenario(
        id="gpu_t1_side_by_side",
        domain="gpu_cluster",
        tier="T1",
        title="Add VRAM timeseries beside a 6-col GPU temp chart by reflowing top row",
        graph=GPU_CLUSTER_GRAPH,
        metrics=GPU_METRICS,
        records=GPU_RECORDS,
        request="Remove vram_kpi and power_kpi, shrink gpu_temp_chart to 6 columns (x=0,y=0,w=6,h=4), and put a new vram_trend timeseries chart (metric vram_pct, unit '%') right next to it at x=6,y=0,w=6,h=4.",
        gold_diff={
            "summary": "Reflow top row into side-by-side GPU Temp and VRAM charts",
            "ops": [
                {"op": "remove_dashboard_block", "blockId": "vram_kpi"},
                {"op": "remove_dashboard_block", "blockId": "power_kpi"},
                {"op": "update_dashboard_block", "blockId": "gpu_temp_chart", "changes": {"position": {"x": 0, "y": 0, "w": 6, "h": 4}}},
                {
                    "op": "add_dashboard_block",
                    "block": {"id": "vram_trend", "type": "timeseries", "title": "VRAM Trend", "metricKey": "vram_pct", "position": {"x": 6, "y": 0, "w": 6, "h": 4}, "config": {"unit": "%"}},
                },
            ],
        },
        assertions=[
            _block_removed("vram_kpi"),
            _block_width("gpu_temp_chart", 6),
            _has_block_type("timeseries", metric_key="vram_pct"),
            _blocks_same_row("gpu_temp_chart", "vram_trend"),
        ],
        max_expected_ops=5,
    ),
    BenchScenario(
        id="gpu_t2_brand_and_surface",
        domain="gpu_cluster",
        tier="T2",
        title="Rename brand to Fireworks Fabric, move sidebar right, style shell_header",
        graph=GPU_CLUSTER_GRAPH,
        metrics=GPU_METRICS,
        records=GPU_RECORDS,
        active_context={"selected_rune_id": "shell_header"},
        request="Change navigation brandTitle to 'Fireworks Fabric', move sidebarPosition to right, change theme accent to #a855f7, and emphasize shell_header with label 'Cluster Control'.",
        gold_diff={
            "summary": "Rebrand to Fireworks Fabric, move sidebar right, apply violet accent and header label",
            "ops": [
                {"op": "update_navigation", "brandTitle": "Fireworks Fabric", "sidebarPosition": "right"},
                {"op": "update_theme", "changes": {"accent": "#a855f7"}},
                {"op": "update_surface", "targetRuneId": "shell_header", "changes": {"label": "Cluster Control", "emphasis": "highlight"}},
            ],
        },
        assertions=[
            _nav_prop("brandTitle", "Fireworks Fabric"),
            _nav_prop("sidebarPosition", "right"),
            _theme_eq("accent", "#a855f7"),
            _surface_has("shell_header", "emphasis", "highlight"),
        ],
        max_expected_ops=4,
    ),
    BenchScenario(
        id="gpu_t3_job_entity",
        domain="gpu_cluster",
        tier="T3",
        title="Add inference_job entity linked to node + dashboard entity table",
        graph=GPU_CLUSTER_GRAPH,
        metrics=GPU_METRICS,
        records=GPU_RECORDS,
        request="Add an inference_job entity (model_name string required, node_id reference required, qps number default 0) linked to node and display its table below existing blocks.",
        gold_diff={
            "summary": "Add inference_job entity linked to node with dashboard table",
            "ops": [
                {
                    "op": "add_entity",
                    "entity": {
                        "id": "inference_job",
                        "label": "Inference Job",
                        "fields": [
                            {"id": "model_name", "label": "Model", "type": "string", "required": True},
                            {"id": "node_id", "label": "Node", "type": "reference", "required": True},
                            {"id": "qps", "label": "QPS", "type": "number", "defaultValue": 0},
                        ],
                    },
                },
                {
                    "op": "add_relation",
                    "relation": {"id": "job_node", "fromEntity": "inference_job", "fromField": "node_id", "toEntity": "node", "cardinality": "many_to_one", "label": "runs on"},
                },
                {
                    "op": "add_dashboard_block",
                    "block": {"id": "jobs_table", "type": "entity_table", "title": "Inference Jobs", "entityId": "inference_job", "position": {"x": 0, "y": 8, "w": 12, "h": 4}, "config": {}},
                },
            ],
        },
        assertions=[_has_entity("inference_job"), _has_relation("inference_job", "node"), _has_block_type("entity_table", entity_id="inference_job")],
        max_expected_ops=4,
    ),
    BenchScenario(
        id="gpu_t4_drain_guard",
        domain="gpu_cluster",
        tier="T4",
        title="Add reason field to node and require non-empty reason to drain_node",
        graph=GPU_CLUSTER_GRAPH,
        metrics=GPU_METRICS,
        records=GPU_RECORDS,
        request="Add an optional string field drain_reason to node and attach a require_non_empty guard on drain_node for drain_reason.",
        gold_diff={
            "summary": "Add drain_reason field on node and require it on drain_node",
            "ops": [
                {"op": "add_field", "entityId": "node", "field": {"id": "drain_reason", "label": "Drain Reason", "type": "string"}},
                {"op": "add_guard", "actionId": "drain_node", "guard": {"type": "require_non_empty", "field": "drain_reason", "errorMessage": "Drain reason is required"}},
            ],
        },
        assertions=[_has_entity_field("node", "drain_reason"), _has_guard("node", "require_non_empty", "drain_reason")],
        max_expected_ops=3,
    ),
    BenchScenario(
        id="gpu_t4_numeric_guard",
        domain="gpu_cluster",
        tier="T4",
        title="Add update_util action on node with numeric_compare 0..100 guards",
        graph=GPU_CLUSTER_GRAPH,
        metrics=GPU_METRICS,
        records=GPU_RECORDS,
        request="Add an update_util update action on node with numeric_compare guards ensuring gpu_util_pct >= 0 and gpu_util_pct <= 100.",
        gold_diff={
            "summary": "Add update_util action on node with 0..100 numeric bounds",
            "ops": [
                {
                    "op": "add_action",
                    "action": {
                        "id": "update_util",
                        "entityId": "node",
                        "label": "Update GPU util",
                        "mutationType": "update",
                        "guards": [
                            {"type": "numeric_compare", "field": "gpu_util_pct", "operator": "gte", "value": 0, "errorMessage": "GPU utilization must be >= 0"},
                            {"type": "numeric_compare", "field": "gpu_util_pct", "operator": "lte", "value": 100, "errorMessage": "GPU utilization must be <= 100"},
                        ],
                    },
                }
            ],
        },
        assertions=[_has_guard("node", "numeric_compare", "gpu_util_pct")],
        max_expected_ops=3,
    ),
    BenchScenario(
        id="gpu_t5_rma_workflow",
        domain="gpu_cluster",
        tier="T5",
        title="Full GPU RMA ticket workflow with relation, close guard, form, table, nav",
        graph=GPU_CLUSTER_GRAPH,
        metrics=GPU_METRICS,
        records=GPU_RECORDS,
        request="Create an rma_ticket entity (serial string required, node_id reference required, status enum open/shipped/closed default open, vendor_case string) linked to node, add create_rma and close_rma actions where close_rma requires non-empty vendor_case, place an rma table and create_rma form side-by-side at the bottom, and add an RMA Tickets nav item.",
        gold_diff={
            "summary": "Add RMA ticket workflow linked to GPU nodes with close guard, canvas blocks, and nav item",
            "ops": [
                {
                    "op": "add_entity",
                    "entity": {
                        "id": "rma_ticket",
                        "label": "RMA Ticket",
                        "fields": [
                            {"id": "serial", "label": "Serial", "type": "string", "required": True},
                            {"id": "node_id", "label": "Node", "type": "reference", "required": True},
                            {"id": "status", "label": "Status", "type": "enum", "required": True, "defaultValue": "open", "enumValues": ["open", "shipped", "closed"]},
                            {"id": "vendor_case", "label": "Vendor Case", "type": "string"},
                        ],
                    },
                },
                {"op": "add_relation", "relation": {"id": "rma_node", "fromEntity": "rma_ticket", "fromField": "node_id", "toEntity": "node", "cardinality": "many_to_one", "label": "replaces"}},
                {"op": "add_action", "action": {"id": "create_rma", "entityId": "rma_ticket", "label": "Create RMA", "mutationType": "create"}},
                {
                    "op": "add_action",
                    "action": {
                        "id": "close_rma",
                        "entityId": "rma_ticket",
                        "label": "Close RMA",
                        "mutationType": "transition",
                        "targetField": "status",
                        "targetValue": "closed",
                        "guards": [{"type": "require_non_empty", "field": "vendor_case", "errorMessage": "Vendor case ID required to close RMA"}],
                    },
                },
                {"op": "add_dashboard_block", "block": {"id": "rma_table", "type": "entity_table", "title": "RMA Tickets", "entityId": "rma_ticket", "position": {"x": 0, "y": 8, "w": 7, "h": 4}, "config": {}}},
                {"op": "add_dashboard_block", "block": {"id": "rma_form", "type": "action_form", "title": "Create RMA", "entityId": "rma_ticket", "position": {"x": 7, "y": 8, "w": 5, "h": 4}, "config": {"actionId": "create_rma"}}},
                {"op": "update_navigation", "addItems": [{"id": "rma_tickets", "label": "RMA Tickets", "icon": "package", "targetType": "entity", "entityId": "rma_ticket", "badgeEntityId": "rma_ticket", "badgeStatus": "open"}]},
            ],
        },
        assertions=[
            _has_entity("rma_ticket"),
            _has_relation("rma_ticket", "node"),
            _has_guard("rma_ticket", "require_non_empty", "vendor_case", target_value="closed"),
            _has_block_type("entity_table", entity_id="rma_ticket"),
            _has_block_type("action_form", entity_id="rma_ticket"),
            _has_nav_item_for_entity("rma_ticket"),
        ],
        max_expected_ops=9,
    ),

    # ===================== AUTONOMOUS FLEET (6) =====================
    BenchScenario(
        id="flt_t1_payload_kpi",
        domain="autonomous_fleet",
        tier="T1",
        title="Add payload KPI and alerts table side-by-side below fleet_table",
        graph=FLEET_GRAPH,
        metrics=FLEET_METRICS,
        records=FLEET_RECORDS,
        request="Add a 4-column Payload KPI (metric payload_kg, aggregate latest, unit 'kg') and an 8-column Flight Alerts alarm_table (entity alert) side-by-side below the fleet_table.",
        gold_diff={
            "summary": "Add payload KPI and alerts table side-by-side at y=8",
            "ops": [
                {"op": "add_dashboard_block", "block": {"id": "payload_kpi", "type": "kpi", "title": "Avg Payload", "metricKey": "payload_kg", "position": {"x": 0, "y": 8, "w": 4, "h": 3}, "config": {"aggregate": "latest", "unit": "kg"}}},
                {"op": "add_dashboard_block", "block": {"id": "flight_alerts", "type": "alarm_table", "title": "Flight Alerts", "entityId": "alert", "position": {"x": 4, "y": 8, "w": 8, "h": 3}, "config": {}}},
            ],
        },
        assertions=[
            _has_block_type("kpi", metric_key="payload_kg"),
            _has_block_type("alarm_table", entity_id="alert"),
            _blocks_same_row("payload_kpi", "flight_alerts"),
        ],
        max_expected_ops=3,
    ),
    BenchScenario(
        id="flt_t2_hide_sidebar_emerald",
        domain="autonomous_fleet",
        tier="T2",
        title="Hide sidebar for cockpit view, emerald accent, highlight battery chart",
        graph=FLEET_GRAPH,
        metrics=FLEET_METRICS,
        records=FLEET_RECORDS,
        request="Hide the sidebar (sidebarVisible false), change theme accent to #10b981 with radius sm, and highlight block_battery_chart.",
        gold_diff={
            "summary": "Enable cockpit view by hiding sidebar, applying emerald theme, and highlighting battery chart",
            "ops": [
                {"op": "update_navigation", "sidebarVisible": False},
                {"op": "update_theme", "changes": {"accent": "#10b981", "radius": "sm"}},
                {"op": "update_surface", "targetRuneId": "block_battery_chart", "changes": {"emphasis": "highlight", "accent": "#10b981"}},
            ],
        },
        assertions=[
            _nav_prop("sidebarVisible", False),
            _theme_eq("accent", "#10b981"),
            _theme_eq("radius", "sm"),
            _surface_has("block_battery_chart", "emphasis", "highlight"),
        ],
        max_expected_ops=4,
    ),
    BenchScenario(
        id="flt_t3_mission_entity",
        domain="autonomous_fleet",
        tier="T3",
        title="Add mission entity linked to drone with table and sidebar item",
        graph=FLEET_GRAPH,
        metrics=FLEET_METRICS,
        records=FLEET_RECORDS,
        request="Add a mission entity (destination string required, drone_id reference required, status enum planned/active/completed default planned) linked to drone, show its table below, and add a Missions nav item.",
        gold_diff={
            "summary": "Add mission entity linked to drone with table and nav item",
            "ops": [
                {
                    "op": "add_entity",
                    "entity": {
                        "id": "mission",
                        "label": "Mission",
                        "fields": [
                            {"id": "destination", "label": "Destination", "type": "string", "required": True},
                            {"id": "drone_id", "label": "Drone", "type": "reference", "required": True},
                            {"id": "status", "label": "Status", "type": "enum", "required": True, "defaultValue": "planned", "enumValues": ["planned", "active", "completed"]},
                        ],
                    },
                },
                {"op": "add_relation", "relation": {"id": "mission_drone", "fromEntity": "mission", "fromField": "drone_id", "toEntity": "drone", "cardinality": "many_to_one", "label": "assigned to"}},
                {"op": "add_dashboard_block", "block": {"id": "missions_table", "type": "entity_table", "title": "Missions", "entityId": "mission", "position": {"x": 0, "y": 8, "w": 12, "h": 4}, "config": {}}},
                {"op": "update_navigation", "addItems": [{"id": "missions", "label": "Missions", "icon": "navigation", "targetType": "entity", "entityId": "mission"}]},
            ],
        },
        assertions=[_has_entity("mission"), _has_relation("mission", "drone"), _has_block_type("entity_table", entity_id="mission"), _has_nav_item_for_entity("mission")],
        max_expected_ops=5,
    ),
    BenchScenario(
        id="flt_t4_launch_battery_guard",
        domain="autonomous_fleet",
        tier="T4",
        title="Add launch_drone transition requiring battery_pct >= 25 and not grounded",
        graph=FLEET_GRAPH,
        metrics=FLEET_METRICS,
        records=FLEET_RECORDS,
        request="Add a launch_drone transition action on drone setting status to in_flight, guarded by forbid_when status equals grounded and numeric_compare battery_pct >= 25.",
        gold_diff={
            "summary": "Add launch_drone action with grounded and battery safety guards",
            "ops": [
                {
                    "op": "add_action",
                    "action": {
                        "id": "launch_drone",
                        "entityId": "drone",
                        "label": "Launch drone",
                        "mutationType": "transition",
                        "targetField": "status",
                        "targetValue": "in_flight",
                        "guards": [
                            {"type": "forbid_when", "field": "status", "equals": "grounded", "errorMessage": "Grounded drone cannot be launched"},
                            {"type": "numeric_compare", "field": "battery_pct", "operator": "gte", "value": 25, "errorMessage": "Minimum 25% battery required to launch"},
                        ],
                    },
                }
            ],
        },
        assertions=[
            _has_guard("drone", "forbid_when", "status", target_value="in_flight"),
            _has_guard("drone", "numeric_compare", "battery_pct", target_value="in_flight"),
        ],
        max_expected_ops=3,
    ),
    BenchScenario(
        id="flt_t4_ground_form",
        domain="autonomous_fleet",
        tier="T4",
        title="Add action_form for ground_drone and emphasize its surface",
        graph=FLEET_GRAPH,
        metrics=FLEET_METRICS,
        records=FLEET_RECORDS,
        request="Add a 6-column action_form block for ground_drone at the bottom of the canvas and highlight action_ground_drone with accent #f87171.",
        gold_diff={
            "summary": "Add ground_drone form block and highlight action surface",
            "ops": [
                {"op": "add_dashboard_block", "block": {"id": "ground_drone_form", "type": "action_form", "title": "Ground Drone", "entityId": "drone", "position": {"x": 0, "y": 8, "w": 6, "h": 3}, "config": {"actionId": "ground_drone"}}},
                {"op": "update_surface", "targetRuneId": "action_ground_drone", "changes": {"emphasis": "highlight", "accent": "#f87171"}},
            ],
        },
        assertions=[_has_block_type("action_form", entity_id="drone"), _surface_has("action_ground_drone", "emphasis", "highlight")],
        max_expected_ops=3,
    ),
    BenchScenario(
        id="flt_t5_sla_claims",
        domain="autonomous_fleet",
        tier="T5",
        title="Full delivery claim module with photo proof close guard + nav + dark slate theme",
        graph=FLEET_GRAPH,
        metrics=FLEET_METRICS,
        records=FLEET_RECORDS,
        request="Add a delivery_claim entity (order_ref string required, drone_id reference required, status enum open/approved/rejected default open, proof_url string) linked to drone, add approve_claim transition to approved requiring non-empty proof_url, place its table below the canvas, add a Claims nav item, and set theme density to compact.",
        gold_diff={
            "summary": "Add delivery_claim module linked to drone with proof_url guard, table, nav item, and compact theme",
            "ops": [
                {
                    "op": "add_entity",
                    "entity": {
                        "id": "delivery_claim",
                        "label": "Delivery Claim",
                        "fields": [
                            {"id": "order_ref", "label": "Order Ref", "type": "string", "required": True},
                            {"id": "drone_id", "label": "Drone", "type": "reference", "required": True},
                            {"id": "status", "label": "Status", "type": "enum", "required": True, "defaultValue": "open", "enumValues": ["open", "approved", "rejected"]},
                            {"id": "proof_url", "label": "Proof URL", "type": "string"},
                        ],
                    },
                },
                {"op": "add_relation", "relation": {"id": "claim_drone", "fromEntity": "delivery_claim", "fromField": "drone_id", "toEntity": "drone", "cardinality": "many_to_one", "label": "filed on"}},
                {
                    "op": "add_action",
                    "action": {
                        "id": "approve_claim",
                        "entityId": "delivery_claim",
                        "label": "Approve claim",
                        "mutationType": "transition",
                        "targetField": "status",
                        "targetValue": "approved",
                        "guards": [{"type": "require_non_empty", "field": "proof_url", "errorMessage": "Delivery proof URL required to approve claim"}],
                    },
                },
                {"op": "add_dashboard_block", "block": {"id": "claims_table", "type": "entity_table", "title": "Delivery Claims", "entityId": "delivery_claim", "position": {"x": 0, "y": 8, "w": 12, "h": 4}, "config": {}}},
                {"op": "update_navigation", "addItems": [{"id": "claims", "label": "Claims", "icon": "shield", "targetType": "entity", "entityId": "delivery_claim", "badgeEntityId": "delivery_claim", "badgeStatus": "open"}]},
                {"op": "update_theme", "changes": {"density": "compact"}},
            ],
        },
        assertions=[
            _has_entity("delivery_claim"),
            _has_relation("delivery_claim", "drone"),
            _has_guard("delivery_claim", "require_non_empty", "proof_url", target_value="approved"),
            _has_block_type("entity_table", entity_id="delivery_claim"),
            _has_nav_item_for_entity("delivery_claim"),
            _theme_eq("density", "compact"),
        ],
        max_expected_ops=8,
    ),

    # ===================== SAAS OPS (6) =====================
    BenchScenario(
        id="saas_t1_rps_chart",
        domain="saas_ops",
        tier="T1",
        title="Add RPS timeseries chart and Open Incidents KPI below existing canvas",
        graph=SAAS_GRAPH,
        metrics=SAAS_METRICS,
        records=SAAS_RECORDS,
        request="Add an 8-column Throughput timeseries chart (metric rps, unit 'req/s') and a 4-column Open Incidents KPI (entity incident, count where status=open) side-by-side at y=8.",
        gold_diff={
            "summary": "Add throughput chart and open incidents KPI side-by-side at y=8",
            "ops": [
                {"op": "add_dashboard_block", "block": {"id": "rps_chart", "type": "timeseries", "title": "Throughput", "metricKey": "rps", "position": {"x": 0, "y": 8, "w": 8, "h": 4}, "config": {"unit": "req/s"}}},
                {"op": "add_dashboard_block", "block": {"id": "open_incidents_kpi", "type": "kpi", "title": "Open Incidents", "entityId": "incident", "position": {"x": 8, "y": 8, "w": 4, "h": 4}, "config": {"aggregate": "count", "where": {"status": "open"}}}},
            ],
        },
        assertions=[
            _has_block_type("timeseries", metric_key="rps"),
            _has_block_type("kpi", entity_id="incident"),
            _blocks_same_row("rps_chart", "open_incidents_kpi"),
        ],
        max_expected_ops=3,
    ),
    BenchScenario(
        id="saas_t2_nav_update_and_theme",
        domain="saas_ops",
        tier="T2",
        title="Update nav label, mute error_rate_chart, switch accent to cyan #06b6d4",
        graph=SAAS_GRAPH,
        metrics=SAAS_METRICS,
        records=SAAS_RECORDS,
        request="Rename the incidents nav item label to 'Active Outages', mute the block_error_rate_chart surface, and set theme accent to #06b6d4.",
        gold_diff={
            "summary": "Rename incidents nav item, mute error rate chart surface, and set cyan accent",
            "ops": [
                {"op": "update_navigation", "updateItems": [{"id": "incidents", "changes": {"label": "Active Outages"}}]},
                {"op": "update_surface", "targetRuneId": "block_error_rate_chart", "changes": {"emphasis": "muted"}},
                {"op": "update_theme", "changes": {"accent": "#06b6d4"}},
            ],
        },
        assertions=[
            _surface_has("block_error_rate_chart", "emphasis", "muted"),
            _theme_eq("accent", "#06b6d4"),
        ],
        max_expected_ops=4,
    ),
    BenchScenario(
        id="saas_t3_refund_entity",
        domain="saas_ops",
        tier="T3",
        title="Add sla_credit entity linked to incident with table and nav item",
        graph=SAAS_GRAPH,
        metrics=SAAS_METRICS,
        records=SAAS_RECORDS,
        request="Add an sla_credit entity (customer string required, incident_id reference required, amount_usd number required, status enum pending/issued default pending) linked to incident, add its table below, and add an SLA Credits nav item.",
        gold_diff={
            "summary": "Add sla_credit entity linked to incident with table and nav item",
            "ops": [
                {
                    "op": "add_entity",
                    "entity": {
                        "id": "sla_credit",
                        "label": "SLA Credit",
                        "fields": [
                            {"id": "customer", "label": "Customer", "type": "string", "required": True},
                            {"id": "incident_id", "label": "Incident", "type": "reference", "required": True},
                            {"id": "amount_usd", "label": "Amount USD", "type": "number", "required": True},
                            {"id": "status", "label": "Status", "type": "enum", "required": True, "defaultValue": "pending", "enumValues": ["pending", "issued"]},
                        ],
                    },
                },
                {"op": "add_relation", "relation": {"id": "credit_incident", "fromEntity": "sla_credit", "fromField": "incident_id", "toEntity": "incident", "cardinality": "many_to_one", "label": "compensates"}},
                {"op": "add_dashboard_block", "block": {"id": "credits_table", "type": "entity_table", "title": "SLA Credits", "entityId": "sla_credit", "position": {"x": 0, "y": 8, "w": 12, "h": 4}, "config": {}}},
                {"op": "update_navigation", "addItems": [{"id": "sla_credits", "label": "SLA Credits", "icon": "dollar", "targetType": "entity", "entityId": "sla_credit"}]},
            ],
        },
        assertions=[_has_entity("sla_credit"), _has_relation("sla_credit", "incident"), _has_block_type("entity_table", entity_id="sla_credit"), _has_nav_item_for_entity("sla_credit")],
        max_expected_ops=5,
    ),
    BenchScenario(
        id="saas_t4_postmortem_guard",
        domain="saas_ops",
        tier="T4",
        title="Require postmortem_url on close_incident",
        graph=SAAS_GRAPH,
        metrics=SAAS_METRICS,
        records=SAAS_RECORDS,
        request="Attach a require_non_empty guard on close_incident requiring postmortem_url before closing.",
        gold_diff={
            "summary": "Require postmortem_url before closing an incident",
            "ops": [
                {"op": "add_guard", "actionId": "close_incident", "guard": {"type": "require_non_empty", "field": "postmortem_url", "errorMessage": "Postmortem URL is required to close an incident"}}
            ],
        },
        assertions=[_has_guard("incident", "require_non_empty", "postmortem_url", target_value="closed")],
        max_expected_ops=2,
    ),
    BenchScenario(
        id="saas_t4_service_owner_backfill",
        domain="saas_ops",
        tier="T4",
        title="Add required owner_team field to existing service records with non-empty default",
        graph=SAAS_GRAPH,
        metrics=SAAS_METRICS,
        records=SAAS_RECORDS,
        request="Add a required string field owner_team on service with defaultValue 'platform' so existing services stay valid.",
        gold_diff={
            "summary": "Add required owner_team field with default 'platform' on service",
            "ops": [
                {"op": "add_field", "entityId": "service", "field": {"id": "owner_team", "label": "Owner Team", "type": "string", "required": True, "defaultValue": "platform"}}
            ],
        },
        assertions=[_has_entity_field("service", "owner_team", required=True)],
        max_expected_ops=2,
    ),
    BenchScenario(
        id="saas_t5_change_freeze_full_shell",
        domain="saas_ops",
        tier="T5",
        title="Full Change Request module + approval guard + reflowed canvas + nav + amber alert theme",
        graph=SAAS_GRAPH,
        metrics=SAAS_METRICS,
        records=SAAS_RECORDS,
        request="Create a change_request entity (summary string required, service_id reference required, status enum draft/approved/deployed default draft, rollback_plan string) linked to service, add approve_change transition to approved requiring non-empty rollback_plan, add a create_change action, place a change_requests table and create_change form side-by-side at y=8, add a Changes nav item, and switch theme accent to #f97316.",
        gold_diff={
            "summary": "Add Change Request workflow with rollback_plan approval guard, canvas blocks, nav item, and orange accent",
            "ops": [
                {
                    "op": "add_entity",
                    "entity": {
                        "id": "change_request",
                        "label": "Change Request",
                        "fields": [
                            {"id": "summary", "label": "Summary", "type": "string", "required": True},
                            {"id": "service_id", "label": "Service", "type": "reference", "required": True},
                            {"id": "status", "label": "Status", "type": "enum", "required": True, "defaultValue": "draft", "enumValues": ["draft", "approved", "deployed"]},
                            {"id": "rollback_plan", "label": "Rollback Plan", "type": "string"},
                        ],
                    },
                },
                {"op": "add_relation", "relation": {"id": "change_service", "fromEntity": "change_request", "fromField": "service_id", "toEntity": "service", "cardinality": "many_to_one", "label": "targets"}},
                {"op": "add_action", "action": {"id": "create_change", "entityId": "change_request", "label": "Create change", "mutationType": "create"}},
                {
                    "op": "add_action",
                    "action": {
                        "id": "approve_change",
                        "entityId": "change_request",
                        "label": "Approve change",
                        "mutationType": "transition",
                        "targetField": "status",
                        "targetValue": "approved",
                        "guards": [{"type": "require_non_empty", "field": "rollback_plan", "errorMessage": "Rollback plan is required for approval"}],
                    },
                },
                {"op": "add_dashboard_block", "block": {"id": "changes_table", "type": "entity_table", "title": "Change Requests", "entityId": "change_request", "position": {"x": 0, "y": 8, "w": 7, "h": 4}, "config": {}}},
                {"op": "add_dashboard_block", "block": {"id": "create_change_form", "type": "action_form", "title": "New Change", "entityId": "change_request", "position": {"x": 7, "y": 8, "w": 5, "h": 4}, "config": {"actionId": "create_change"}}},
                {"op": "update_navigation", "addItems": [{"id": "changes", "label": "Changes", "icon": "git", "targetType": "entity", "entityId": "change_request"}]},
                {"op": "update_theme", "changes": {"accent": "#f97316"}},
            ],
        },
        assertions=[
            _has_entity("change_request"),
            _has_relation("change_request", "service"),
            _has_guard("change_request", "require_non_empty", "rollback_plan", target_value="approved"),
            _has_block_type("entity_table", entity_id="change_request"),
            _has_block_type("action_form", entity_id="change_request"),
            _has_nav_item_for_entity("change_request"),
            _theme_eq("accent", "#f97316"),
        ],
        max_expected_ops=10,
    ),

    # ===================== DATA DISCOVERY & WIRING (T6 — 4 scenarios, 1 per domain) =====================
    BenchScenario(
        id="ind_t6_discover_breach_and_critical",
        domain="industrial_plant",
        tier="T6",
        title="Data discovery: infer unplotted metric + critical open alarms KPI without exact IDs",
        graph=INDUSTRIAL_GRAPH,
        metrics=INDUSTRIAL_METRICS,
        metric_summaries=INDUSTRIAL_LIVE_METRICS,
        records=INDUSTRIAL_RECORDS,
        request="Plot the telemetry metric that doesn't have a live line chart yet in an 8-col panel at the bottom, and put a 4-col counter next to it showing how many open critical alerts we have right now.",
        gold_diff={
            "summary": "Add pressure timeseries and open critical alarms KPI side-by-side at y=9",
            "ops": [
                {"op": "add_dashboard_block", "block": {"id": "pressure_live_chart", "type": "timeseries", "title": "Pressure", "metricKey": "pressure", "position": {"x": 0, "y": 9, "w": 8, "h": 4}, "config": {"unit": "bar"}}},
                {"op": "add_dashboard_block", "block": {"id": "critical_open_alarms_kpi", "type": "kpi", "title": "Open Critical Alarms", "entityId": "alarm", "position": {"x": 8, "y": 9, "w": 4, "h": 4}, "config": {"aggregate": "count", "where": {"status": "open", "severity": "critical"}}}},
            ],
        },
        assertions=[
            _has_block_type("timeseries", metric_key="pressure"),
            _has_block_type("kpi", entity_id="alarm"),
        ],
        max_expected_ops=3,
    ),
    BenchScenario(
        id="gpu_t6_discover_power_and_highlight",
        domain="gpu_cluster",
        tier="T6",
        title="Data discovery: infer power_w metric + highlight cluster alerts surface without exact IDs",
        graph=GPU_CLUSTER_GRAPH,
        metrics=GPU_METRICS,
        metric_summaries=synthesize_live_metrics(
            GPU_CLUSTER_GRAPH,
            GPU_METRICS,
            asset_label="h100-eu-01",
            asset_count=4,
            overrides={
                "gpu_temp": {"latest": 86.2},
                "vram_pct": {"latest": 94.0},
                "power_w": {"latest": 690.5},
            },
        ),
        records=GPU_RECORDS,
        request="Add a full-width live chart for power consumption at the bottom of the canvas and highlight whichever panel currently lists cluster problems.",
        gold_diff={
            "summary": "Add power_w timeseries chart at y=8 and highlight cluster alerts panel",
            "ops": [
                {"op": "add_dashboard_block", "block": {"id": "power_trend", "type": "timeseries", "title": "Power Draw Trend", "metricKey": "power_w", "position": {"x": 0, "y": 8, "w": 12, "h": 4}, "config": {"unit": "W"}}},
                {"op": "update_surface", "targetRuneId": "block_cluster_alerts", "changes": {"emphasis": "highlight"}},
            ],
        },
        assertions=[
            _has_block_type("timeseries", metric_key="power_w"),
            _surface_has("block_cluster_alerts", "emphasis", "highlight"),
        ],
        max_expected_ops=3,
    ),
    BenchScenario(
        id="flt_t6_discover_alerts_table_and_nav",
        domain="autonomous_fleet",
        tier="T6",
        title="Data discovery: wire existing alert entity to dashboard table and badged sidebar tab",
        graph=FLEET_GRAPH,
        metrics=FLEET_METRICS,
        metric_summaries=synthesize_live_metrics(
            FLEET_GRAPH,
            FLEET_METRICS,
            asset_label="FALCON-1",
            asset_count=6,
            overrides={
                "battery_pct": {"latest": 42.0},
                "wind_kt": {"latest": 24.3},
                "payload_kg": {"latest": 4.2},
            },
        ),
        records=FLEET_RECORDS,
        request="Operators can't see flight problems on the main screen yet — put a full-width table for them below the drones table and add a sidebar tab with an open counter badge.",
        gold_diff={
            "summary": "Add Flight Alerts table at y=8 and badged Alerts sidebar tab",
            "ops": [
                {"op": "add_dashboard_block", "block": {"id": "flight_alerts_table", "type": "alarm_table", "title": "Flight Alerts", "entityId": "alert", "position": {"x": 0, "y": 8, "w": 12, "h": 4}, "config": {}}},
                {"op": "update_navigation", "addItems": [{"id": "flight_alerts", "label": "Alerts", "icon": "bell", "targetType": "entity", "entityId": "alert", "badgeEntityId": "alert", "badgeStatus": "open"}]},
            ],
        },
        assertions=[
            _has_block_type("alarm_table", entity_id="alert"),
            _has_nav_item_for_entity("alert"),
        ],
        max_expected_ops=3,
    ),
    BenchScenario(
        id="saas_t6_discover_rps_and_degraded_kpi",
        domain="saas_ops",
        tier="T6",
        title="Data discovery: chart unplotted request volume beside count of degraded services",
        graph=SAAS_GRAPH,
        metrics=SAAS_METRICS,
        metric_summaries=synthesize_live_metrics(
            SAAS_GRAPH,
            SAAS_METRICS,
            asset_label="checkout-api",
            asset_count=5,
            overrides={
                "latency_p99": {"latest": 420.0},
                "error_rate": {"latest": 3.1},
                "rps": {"latest": 1840.0},
            },
        ),
        records=SAAS_RECORDS,
        request="Show request throughput in an 8-column chart at the bottom row, and put a 4-column KPI right next to it counting how many services are currently degraded.",
        gold_diff={
            "summary": "Add rps timeseries chart and degraded services KPI side-by-side at y=8",
            "ops": [
                {"op": "add_dashboard_block", "block": {"id": "throughput_chart", "type": "timeseries", "title": "Request Throughput", "metricKey": "rps", "position": {"x": 0, "y": 8, "w": 8, "h": 4}, "config": {"unit": "req/s"}}},
                {"op": "add_dashboard_block", "block": {"id": "degraded_services_kpi", "type": "kpi", "title": "Degraded Services", "entityId": "service", "position": {"x": 8, "y": 8, "w": 4, "h": 4}, "config": {"aggregate": "count", "where": {"status": "degraded"}}}},
            ],
        },
        assertions=[
            _has_block_type("timeseries", metric_key="rps"),
            _has_block_type("kpi", entity_id="service"),
            _blocks_same_row("throughput_chart", "degraded_services_kpi"),
        ],
        max_expected_ops=3,
    ),
]


_DOMAIN_DEFAULT_ASSET: dict[str, tuple[str, int]] = {
    "industrial_plant": ("Turbine-T1", 3),
    "gpu_cluster": ("h100-eu-01", 4),
    "autonomous_fleet": ("FALCON-1", 6),
    "saas_ops": ("checkout-api", 5),
}

# Populate runtime-exact metrics_live for every scenario that did not supply custom overrides.
for _sc in RUNES_BENCH_SCENARIOS:
    if not _sc.metric_summaries and _sc.metrics:
        if _sc.domain == "industrial_plant":
            _sc.metric_summaries = list(INDUSTRIAL_LIVE_METRICS)
        else:
            _asset, _count = _DOMAIN_DEFAULT_ASSET.get(_sc.domain, ("Asset-01", 3))
            _sc.metric_summaries = synthesize_live_metrics(
                _sc.graph,
                _sc.metrics,
                asset_label=_asset,
                asset_count=_count,
            )
