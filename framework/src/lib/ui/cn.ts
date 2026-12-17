export type ClassPart = string | false | null | undefined;

export function cn(...parts: ClassPart[]): string {
  return parts
    .filter((part): part is string => typeof part === "string" && part.length > 0)
    .join(" ");
}
