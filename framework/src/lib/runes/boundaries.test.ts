import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const SRC_DIR = path.resolve(import.meta.dirname, "..");

const FORBIDDEN_SOURCE_PATTERNS: Array<{ name: string; pattern: RegExp }> = [
  { name: "next or react import", pattern: /from\s+["'](next\/|react["'])/ },
  {
    name: "sqlite, db, http, server, ui, presets or compile import",
    pattern:
      /from\s+["'](better-sqlite3|@\/lib\/db|@\/lib\/http|@\/lib\/server|@\/lib\/ui|@\/lib\/presets|@\/lib\/compile)/,
  },
  { name: "node builtin import", pattern: /from\s+["']node:/ },
  { name: "node builtin require", pattern: /require\(\s*["']node:/ },
  {
    name: "dynamic import",
    pattern:
      /\bimport\(\s*["'](next\/|react["']|better-sqlite3|node:|@\/lib\/db|@\/lib\/http|@\/lib\/server|@\/lib\/ui|@\/lib\/presets|@\/lib\/compile)/,
  },
  {
    name: "require call",
    pattern:
      /\brequire\(\s*["'](next\/|react["']|better-sqlite3|node:|@\/lib\/db|@\/lib\/http|@\/lib\/server|@\/lib\/ui|@\/lib\/presets|@\/lib\/compile)/,
  },
];

function sourceFiles(directory: string): string[] {
  return fs
    .readdirSync(directory)
    .filter((name) => name.endsWith(".ts") && !name.endsWith(".test.ts"))
    .map((name) => path.join(directory, name));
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

  it("has no next, react, sqlite, node builtin, dynamic import or require in src/lib/runes and dom-inspector", () => {
    const leaks: string[] = [];

    for (const file of coreFiles) {
      const text = fs.readFileSync(file, "utf8");

      for (const check of FORBIDDEN_SOURCE_PATTERNS) {
        if (check.pattern.test(text)) {
          leaks.push(`${path.relative(SRC_DIR, file)}: ${check.name}`);
        }
      }
    }

    expect(leaks).toEqual([]);
  });

  it("catches dynamic imports, require calls and node builtins in a sample", () => {
    const samples = [
      'const x = await import("node:fs");',
      'const y = require("better-sqlite3");',
      'import fs from "node:fs";',
      'const z = await import("next/server");',
    ];

    for (const sample of samples) {
      const matched = FORBIDDEN_SOURCE_PATTERNS.some((check) => check.pattern.test(sample));
      expect(matched).toBe(true);
    }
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
