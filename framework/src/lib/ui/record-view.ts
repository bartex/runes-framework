import type { Scalar, SortDirection, StoredRecord } from "@/lib/runes/schema";

const ASSET_PREFIX = "asset";
const NON_ALPHANUMERIC = /[^a-z0-9]/g;

export function normalizeAssetKey(value: string): string {
  return value.toLowerCase().replace(NON_ALPHANUMERIC, "");
}

function withoutAssetPrefix(key: string): string {
  if (key.startsWith(ASSET_PREFIX) && key.length > ASSET_PREFIX.length) {
    return key.slice(ASSET_PREFIX.length);
  }

  return key;
}

export function matchesAssetFilter(
  assetId: string,
  label: string,
  filters: readonly string[] | undefined,
): boolean {
  if (filters === undefined || filters.length === 0) {
    return true;
  }

  const idKey = normalizeAssetKey(assetId);
  const shortIdKey = withoutAssetPrefix(idKey);
  const labelKey = normalizeAssetKey(label);

  return filters.some((filter) => {
    const filterKey = normalizeAssetKey(filter);

    if (filterKey.length === 0) {
      return false;
    }

    if (filterKey === idKey || filterKey === labelKey) {
      return true;
    }

    return withoutAssetPrefix(filterKey) === shortIdKey;
  });
}

function isEmpty(value: Scalar | undefined): boolean {
  return value === undefined || value === null || value === "";
}

function compareValues(first: Scalar | undefined, second: Scalar | undefined): number {
  if (typeof first === "number" && typeof second === "number") {
    return first - second;
  }

  if (typeof first === "boolean" && typeof second === "boolean") {
    return Number(first) - Number(second);
  }

  return String(first).localeCompare(String(second), "en", { numeric: true });
}

export function sortRecords(
  records: readonly StoredRecord[],
  sortBy: string | undefined,
  direction: SortDirection = "asc",
): StoredRecord[] {
  const copy = [...records];

  if (sortBy === undefined) {
    return copy;
  }

  const sign = direction === "desc" ? -1 : 1;

  return copy.sort((first, second) => {
    const firstValue = first.data[sortBy];
    const secondValue = second.data[sortBy];
    const firstEmpty = isEmpty(firstValue);
    const secondEmpty = isEmpty(secondValue);

    if (firstEmpty && secondEmpty) {
      return 0;
    }

    if (firstEmpty) {
      return 1;
    }

    if (secondEmpty) {
      return -1;
    }

    return sign * compareValues(firstValue, secondValue);
  });
}
