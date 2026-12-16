import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const SRC_DIR = path.resolve(import.meta.dirname, "..");

const FORBIDDEN_IMPORT =
  /from\s+["'](next\/|react["']|better-sqlite3|@\/lib\/db|@\/lib\/http|@\/lib\/server|@\/lib\/ui|@\/lib\/presets|@\/lib\/compile)/;

function sourceFiles(directory: string): string[] {
  return fs
    .readdirSync(directory)
    .filter((name) => name.endsWith(".ts") && !name.endsWith(".test.ts"))
    .map((name) => path.join(directory, name));
}

function importLines(file: string): string[] {
  return fs
    .readFileSync(file, "utf8")
    .split("\n")
    .filter((line) => line.trimStart().startsWith("import") || line.includes('from "'));
}

describe("framework-agnostic core boundaries", () => {
  const coreFiles = [
    ...sourceFiles(path.join(SRC_DIR, "runes")),
    path.join(SRC_DIR, "ui", "dom-inspector.ts"),
  ];

  it("finds the core files to check", () => {
    expect(coreFiles.length).toBeGreaterThanOrEqual(8);
    expect(coreFiles.some((file) => file.endsWith("engine.ts"))).toBe(true);
  });

  it("has no next, react, sqlite, db, http or preset imports in src/lib/runes and dom-inspector", () => {
    const leaks: string[] = [];

    for (const file of coreFiles) {
      for (const line of importLines(file)) {
        if (FORBIDDEN_IMPORT.test(line)) {
          leaks.push(`${path.relative(SRC_DIR, file)}: ${line.trim()}`);
        }
      }
    }

    expect(leaks).toEqual([]);
  });

  it("exposes the core through one barrel", async () => {
    const barrel = await import("./index");

    expect(typeof barrel.inspect).toBe("function");
    expect(typeof barrel.verify).toBe("function");
    expect(typeof barrel.apply).toBe("function");
    expect(typeof barrel.rollback).toBe("function");
    expect(typeof barrel.MemoryDataSource).toBe("function");
    expect(typeof barrel.summarizeLiveMetrics).toBe("function");
    expect(barrel.AppGraphSchema).toBeDefined();
    expect(barrel.AtomicGraphDiffSchema).toBeDefined();
  });
});
