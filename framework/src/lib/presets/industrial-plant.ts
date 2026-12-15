import { AppGraphSchema, type StoredRecord } from "@/lib/runes/schema";
import { generateSeries, minutesBefore, type MetricProfile } from "./telemetry";
import type { Preset, PresetSeed } from "./types";

const TELEMETRY_POINTS = 60;
const TELEMETRY_STEP_MINUTES = 1;

export const TURBINE_T1_ID = "asset-t1";
export const COMPRESSOR_C2_ID = "asset-c2";
export const HEAT_EXCHANGER_HX4_ID = "asset-hx4";
export const CRITICAL_TURBINE_ALARM_ID = "alarm-0001";

export const industrialPlantGraph = AppGraphSchema.parse({
  id: "plant_ops",
  version: 1,
  name: "Industrial Plant Ops",
  domain: "industrial_plant",
  entities: [
    {
      id: "asset",
      label: "Asset",
      fields: [
        { id: "name", label: "Name", type: "string", required: true },
        {
          id: "kind",
          label: "Kind",
          type: "enum",
          required: true,
          enumValues: ["turbine", "compressor", "heat_exchanger"],
        },
        { id: "area", label: "Plant area", type: "string" },
        {
          id: "status",
          label: "Status",
          type: "enum",
          required: true,
          defaultValue: "running",
          enumValues: ["running", "degraded", "stopped"],
        },
        { id: "load_pct", label: "Load %", type: "number", defaultValue: 80 },
      ],
    },
    {
      id: "alarm",
      label: "Alarm",
      fields: [
        { id: "title", label: "Title", type: "string", required: true },
        { id: "asset_id", label: "Asset", type: "reference", required: true },
        {
          id: "severity",
          label: "Severity",
          type: "enum",
          required: true,
          enumValues: ["info", "warning", "critical"],
        },
        { id: "metric_key", label: "Metric", type: "string", required: true },
        { id: "value", label: "Value", type: "number", required: true },
        { id: "threshold", label: "Threshold", type: "number", required: true },
        {
          id: "status",
          label: "Status",
          type: "enum",
          required: true,
          defaultValue: "open",
          enumValues: ["open", "acknowledged", "closed"],
        },
        { id: "raised_at", label: "Raised at", type: "datetime", required: true },
        { id: "note", label: "Closing note", type: "string" },
      ],
    },
  ],
  relations: [
    {
      id: "alarm_asset",
      fromEntity: "alarm",
      fromField: "asset_id",
      toEntity: "asset",
      cardinality: "many_to_one",
      label: "raised on",
    },
  ],
  actions: [
    {
      id: "acknowledge_alarm",
      entityId: "alarm",
      label: "Acknowledge alarm",
      mutationType: "transition",
      targetField: "status",
      targetValue: "acknowledged",
      guards: [
        {
          type: "forbid_when",
          field: "status",
          equals: "closed",
          errorMessage: "A closed alarm cannot be acknowledged",
        },
      ],
    },
    {
      id: "close_alarm",
      entityId: "alarm",
      label: "Close alarm",
      mutationType: "transition",
      targetField: "status",
      targetValue: "closed",
      guards: [
        {
          type: "forbid_when",
          field: "status",
          equals: "closed",
          errorMessage: "This alarm is already closed",
        },
        {
          type: "require_non_empty",
          field: "note",
          errorMessage: "Add a closing note before closing the alarm",
        },
      ],
    },
    {
      id: "adjust_load",
      entityId: "asset",
      label: "Adjust load",
      mutationType: "update",
      guards: [
        {
          type: "forbid_when",
          field: "status",
          equals: "stopped",
          errorMessage: "A stopped asset cannot take a new load setpoint",
        },
        {
          type: "numeric_compare",
          field: "load_pct",
          operator: "gte",
          value: 0,
          errorMessage: "Load cannot be negative",
        },
        {
          type: "numeric_compare",
          field: "load_pct",
          operator: "lte",
          value: 100,
          errorMessage: "Load cannot exceed 100%",
        },
      ],
    },
  ],
  dashboardBlocks: [
    {
      id: "temperature_trend",
      type: "timeseries",
      title: "Temperature",
      metricKey: "temperature",
      position: { x: 0, y: 0, w: 6, h: 4 },
      config: { unit: "°C", threshold: 580 },
    },
    {
      id: "vibration_trend",
      type: "timeseries",
      title: "Vibration",
      metricKey: "vibration",
      position: { x: 6, y: 0, w: 6, h: 4 },
      config: { unit: "mm/s", threshold: 6.5 },
    },
    {
      id: "open_alarms_kpi",
      type: "kpi",
      title: "Open alarms",
      entityId: "alarm",
      position: { x: 0, y: 4, w: 3, h: 2 },
      config: { aggregate: "count", where: { status: "open" } },
    },
    {
      id: "pressure_kpi",
      type: "kpi",
      title: "Pressure",
      metricKey: "pressure",
      position: { x: 3, y: 4, w: 3, h: 2 },
      config: { aggregate: "latest", unit: "bar" },
    },
    {
      id: "active_alarms",
      type: "alarm_table",
      title: "Active alarms",
      entityId: "alarm",
      position: { x: 6, y: 4, w: 6, h: 5 },
      config: {},
    },
    {
      id: "asset_fleet",
      type: "entity_table",
      title: "Assets",
      entityId: "asset",
      position: { x: 0, y: 6, w: 6, h: 3 },
      config: {},
    },
  ],
  theme: {
    background: "#f2f2f3",
    surface: "#ffffff",
    surfaceAlt: "#f7f7f8",
    border: "#e3e3e7",
    text: "#0b0b0d",
    textMuted: "#5d5d66",
    accent: "#2552d0",
    danger: "#c0262d",
    warning: "#9a5800",
    success: "#18794a",
    radius: "md",
    density: "comfortable",
  },
  navigation: {
    brandTitle: "Runes Plant Ops",
    sidebarVisible: true,
    sidebarPosition: "left",
    items: [
      { id: "overview", label: "Overview", icon: "gauge", targetType: "dashboard" },
      { id: "assets", label: "Assets", icon: "box", targetType: "entity", entityId: "asset" },
      {
        id: "alarms",
        label: "Alarms",
        icon: "bell",
        targetType: "entity",
        entityId: "alarm",
        badgeEntityId: "alarm",
        badgeStatus: "open",
      },
    ],
  },
  surfaces: {},
});

const metricProfiles: MetricProfile[] = [
  {
    assetId: TURBINE_T1_ID,
    metricKey: "temperature",
    baseline: 540,
    noise: 3,
    rampStartsMinutesAgo: 12,
    rampPerMinute: 6,
  },
  {
    assetId: TURBINE_T1_ID,
    metricKey: "vibration",
    baseline: 4.2,
    noise: 0.15,
    rampStartsMinutesAgo: 12,
    rampPerMinute: 0.2,
  },
  { assetId: TURBINE_T1_ID, metricKey: "pressure", baseline: 42, noise: 0.4 },
  { assetId: COMPRESSOR_C2_ID, metricKey: "temperature", baseline: 95, noise: 1.5 },
  {
    assetId: COMPRESSOR_C2_ID,
    metricKey: "vibration",
    baseline: 6.1,
    noise: 0.2,
    rampStartsMinutesAgo: 30,
    rampPerMinute: 0.03,
  },
  { assetId: COMPRESSOR_C2_ID, metricKey: "pressure", baseline: 18, noise: 0.3 },
  { assetId: HEAT_EXCHANGER_HX4_ID, metricKey: "temperature", baseline: 180, noise: 2 },
  { assetId: HEAT_EXCHANGER_HX4_ID, metricKey: "vibration", baseline: 1.1, noise: 0.05 },
  { assetId: HEAT_EXCHANGER_HX4_ID, metricKey: "pressure", baseline: 9.6, noise: 0.15 },
];

function buildRecords(now: Date): StoredRecord[] {
  return [
    {
      id: TURBINE_T1_ID,
      entityId: "asset",
      data: {
        name: "Turbine-T1",
        kind: "turbine",
        area: "Power block A",
        status: "degraded",
        load_pct: 92,
      },
    },
    {
      id: COMPRESSOR_C2_ID,
      entityId: "asset",
      data: {
        name: "Compressor-C2",
        kind: "compressor",
        area: "Gas train 2",
        status: "running",
        load_pct: 78,
      },
    },
    {
      id: HEAT_EXCHANGER_HX4_ID,
      entityId: "asset",
      data: {
        name: "HeatExchanger-HX4",
        kind: "heat_exchanger",
        area: "Cooling loop",
        status: "running",
        load_pct: 64,
      },
    },
    {
      id: CRITICAL_TURBINE_ALARM_ID,
      entityId: "alarm",
      data: {
        title: "Turbine-T1 exhaust temperature critical",
        asset_id: TURBINE_T1_ID,
        severity: "critical",
        metric_key: "temperature",
        value: 612.4,
        threshold: 580,
        status: "open",
        raised_at: minutesBefore(now, 4),
      },
    },
    {
      id: "alarm-0002",
      entityId: "alarm",
      data: {
        title: "Compressor-C2 vibration above limit",
        asset_id: COMPRESSOR_C2_ID,
        severity: "warning",
        metric_key: "vibration",
        value: 7.1,
        threshold: 6.5,
        status: "open",
        raised_at: minutesBefore(now, 23),
      },
    },
    {
      id: "alarm-0003",
      entityId: "alarm",
      data: {
        title: "HeatExchanger-HX4 pressure drift",
        asset_id: HEAT_EXCHANGER_HX4_ID,
        severity: "info",
        metric_key: "pressure",
        value: 9.8,
        threshold: 9.5,
        status: "acknowledged",
        raised_at: minutesBefore(now, 55),
      },
    },
  ];
}

function buildSeed(now: Date): PresetSeed {
  const window = { now, points: TELEMETRY_POINTS, stepMinutes: TELEMETRY_STEP_MINUTES };
  const telemetry = metricProfiles.flatMap((profile) => generateSeries(profile, window));

  return { records: buildRecords(now), telemetry };
}

export const industrialPlantPreset: Preset = {
  id: "industrial_plant",
  graph: industrialPlantGraph,
  buildSeed,
};
