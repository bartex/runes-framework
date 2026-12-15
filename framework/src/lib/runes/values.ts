import type { FieldDef, NumericOperator, Scalar } from "./schema";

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
