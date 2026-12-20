import { describe, expect, it } from "vitest";
import type { StoredRecord } from "@/lib/runes/schema";
import { matchesAssetFilter, normalizeAssetKey, sortRecords } from "./record-view";

describe("matchesAssetFilter", () => {
  const assetId = "asset-t13";
  const label = "Turbine-T13";

  it("keeps every series without a filter", () => {
    expect(matchesAssetFilter(assetId, label, undefined)).toBe(true);
    expect(matchesAssetFilter(assetId, label, [])).toBe(true);
  });

  it.each(["Turbine-T13", "turbine T13", "asset_t13", "asset-t13", "T13", "t13"])(
    "matches %s",
    (filter) => {
      expect(matchesAssetFilter(assetId, label, [filter])).toBe(true);
    },
  );

  it.each(["T1", "Turbine-T1", "T130", "Compressor-C2", "  "])("rejects %s", (filter) => {
    expect(matchesAssetFilter(assetId, label, [filter])).toBe(false);
  });

  it("matches when any filter entry matches", () => {
    expect(matchesAssetFilter(assetId, label, ["Compressor-C2", "turbine t13"])).toBe(true);
  });

  it("normalizes case and punctuation", () => {
    expect(normalizeAssetKey(" Turbine-T13 ")).toBe("turbinet13");
  });
});

describe("sortRecords", () => {
  const records: StoredRecord[] = [
    { id: "a", entityId: "asset", data: { name: "Turbine-T10", load_pct: 40 } },
    { id: "b", entityId: "asset", data: { name: "Turbine-T2", load_pct: 90 } },
    { id: "c", entityId: "asset", data: { name: "Turbine-T1" } },
  ];

  it("keeps the original order without sortBy", () => {
    expect(sortRecords(records, undefined).map((record) => record.id)).toEqual(["a", "b", "c"]);
  });

  it("sorts numbers descending and keeps empty values last", () => {
    const sorted = sortRecords(records, "load_pct", "desc");

    expect(sorted.map((record) => record.id)).toEqual(["b", "a", "c"]);
  });

  it("sorts labels naturally ascending", () => {
    const sorted = sortRecords(records, "name");

    expect(sorted.map((record) => record.id)).toEqual(["c", "b", "a"]);
  });

  it("does not mutate the input", () => {
    sortRecords(records, "name", "desc");

    expect(records.map((record) => record.id)).toEqual(["a", "b", "c"]);
  });
});
