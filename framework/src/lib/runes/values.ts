import type { FieldDef, NumericOperator, Scalar, Theme } from "./schema";

export function isEmptyValue(value: Scalar | undefined): boolean {
  if (value === undefined || value === null) {
    return true;
  }

  if (typeof value === "string") {
    return value.trim().length === 0;
  }

  return false;
}

export function isValueCompatible(field: FieldDef, value: Scalar): boolean {
  if (value === null) {
    return !field.required;
  }

  switch (field.type) {
    case "string": {
      return typeof value === "string";
    }
    case "number": {
      return typeof value === "number" && Number.isFinite(value);
    }
    case "boolean": {
      return typeof value === "boolean";
    }
    case "enum": {
      const allowedValues = field.enumValues ?? [];
      return typeof value === "string" && allowedValues.includes(value);
    }
    case "datetime": {
      return typeof value === "string" && !Number.isNaN(Date.parse(value));
    }
    case "reference": {
      return typeof value === "string" && value.length > 0;
    }
  }
}

export function describeExpectedValue(field: FieldDef): string {
  if (field.type === "enum") {
    const allowedValues = field.enumValues ?? [];
    return `one of ${allowedValues.join(", ")}`;
  }

  if (field.type === "datetime") {
    return "an ISO 8601 datetime string";
  }

  if (field.type === "reference") {
    return "a record id";
  }

  return `a ${field.type}`;
}

export function compareNumbers(left: number, operator: NumericOperator, right: number): boolean {
  switch (operator) {
    case "lt": {
      return left < right;
    }
    case "lte": {
      return left <= right;
    }
    case "gt": {
      return left > right;
    }
    case "gte": {
      return left >= right;
    }
    case "eq": {
      return left === right;
    }
    case "neq": {
      return left !== right;
    }
  }
}

const TEXT_CONTRAST_MIN = 4.5;
const MUTED_CONTRAST_MIN = 3;
const HEX_RADIX = 16;
const RED_OFFSET = 1;
const GREEN_OFFSET = 3;
const BLUE_OFFSET = 5;
const HEX_PAIR_LENGTH = 2;
const MAX_CHANNEL = 255;

function srgbChannel(channel: number): number {
  const normalized = channel / MAX_CHANNEL;

  if (normalized <= 0.03928) {
    return normalized / 12.92;
  }

  return ((normalized + 0.055) / 1.055) ** 2.4;
}

function readChannel(hex: string, offset: number): number {
  const pair = hex.slice(offset, offset + HEX_PAIR_LENGTH);
  return Number.parseInt(pair, HEX_RADIX);
}

export function relativeLuminance(hex: string): number {
  const red = srgbChannel(readChannel(hex, RED_OFFSET));
  const green = srgbChannel(readChannel(hex, GREEN_OFFSET));
  const blue = srgbChannel(readChannel(hex, BLUE_OFFSET));

  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

export function contrastRatio(first: string, second: string): number {
  const firstLuminance = relativeLuminance(first);
  const secondLuminance = relativeLuminance(second);
  const lighter = Math.max(firstLuminance, secondLuminance);
  const darker = Math.min(firstLuminance, secondLuminance);

  return (lighter + 0.05) / (darker + 0.05);
}

export interface ContrastRequirement {
  foreground: keyof Theme;
  background: keyof Theme;
  minimum: number;
}

export const CONTRAST_REQUIREMENTS: ContrastRequirement[] = [
  { foreground: "text", background: "background", minimum: TEXT_CONTRAST_MIN },
  { foreground: "text", background: "surface", minimum: TEXT_CONTRAST_MIN },
  { foreground: "textMuted", background: "background", minimum: MUTED_CONTRAST_MIN },
  { foreground: "textMuted", background: "surface", minimum: MUTED_CONTRAST_MIN },
];

export function meetsContrast(foreground: string, background: string, minimum: number): boolean {
  return contrastRatio(foreground, background) >= minimum;
}

export { TEXT_CONTRAST_MIN, MUTED_CONTRAST_MIN };
