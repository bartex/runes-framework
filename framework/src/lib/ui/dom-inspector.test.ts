import { describe, expect, it } from "vitest";
import {
  formatDomSummary,
  inspectDomTree,
  MAX_DOM_NODES,
  MAX_LABEL_LENGTH,
  summarizeDomNode,
  type DomElementLike,
  type DomNodeSummary,
} from "./dom-inspector";

interface FakeOptions {
  runeId?: string;
  runeKind?: string;
  text?: string;
  ariaLabel?: string;
  title?: string;
  rect?: { left: number; top: number; width: number; height: number };
  parent?: DomElementLike | null;
}

function fakeElement(options: FakeOptions): DomElementLike {
  const rect = options.rect ?? { left: 0, top: 0, width: 100, height: 40 };

  return {
    dataset: { runeId: options.runeId, runeKind: options.runeKind },
    parentElement: options.parent ?? null,
    textContent: options.text ?? null,
    getAttribute: (name) => {
      if (name === "aria-label") {
        return options.ariaLabel ?? null;
      }
      if (name === "title") {
        return options.title ?? null;
      }
      return null;
    },
    getBoundingClientRect: () => rect,
  };
}

function fakeRoot(elements: DomElementLike[]) {
  return {
    querySelectorAll: () => elements,
  };
}

describe("summarizeDomNode", () => {
  it("collects rune id, kind, label, rounded rect and visibility", () => {
    const element = fakeElement({
      runeId: "block_temperature_trend",
      runeKind: "block",
      text: "  Temperature\n  Last 60 minutes ",
      rect: { left: 16.4, top: 72.6, width: 704.2, height: 335.8 },
    });

    expect(summarizeDomNode(element)).toEqual({
      runeId: "block_temperature_trend",
      kind: "block",
      parentRuneId: null,
      label: "Temperature Last 60 minutes",
      rect: { x: 16, y: 73, w: 704, h: 336 },
      visible: true,
    });
  });

  it("finds the nearest ancestor rune id", () => {
    const sidebar = fakeElement({ runeId: "shell_sidebar", runeKind: "shell" });
    const wrapper = fakeElement({ parent: sidebar });
    const navItem = fakeElement({ runeId: "nav_alarms", runeKind: "nav", parent: wrapper });

    expect(summarizeDomNode(navItem)?.parentRuneId).toBe("shell_sidebar");
  });

  it("truncates long labels and falls back to aria-label or title", () => {
    const long = fakeElement({ runeId: "block_long", runeKind: "block", text: "x".repeat(120) });
    const labelled = fakeElement({ runeId: "nav_x", runeKind: "nav", ariaLabel: "Alarms" });
    const titled = fakeElement({ runeId: "nav_y", runeKind: "nav", title: "Work Orders" });

    expect(summarizeDomNode(long)?.label).toHaveLength(MAX_LABEL_LENGTH);
    expect(summarizeDomNode(labelled)?.label).toBe("Alarms");
    expect(summarizeDomNode(titled)?.label).toBe("Work Orders");
  });

  it("marks zero-size nodes as not visible and ignores elements without a rune id", () => {
    const collapsed = fakeElement({
      runeId: "shell_sidebar",
      runeKind: "shell",
      rect: { left: 0, top: 0, width: 0, height: 0 },
    });

    expect(summarizeDomNode(collapsed)?.visible).toBe(false);
    expect(summarizeDomNode(fakeElement({ text: "no rune" }))).toBeNull();
  });
});

describe("inspectDomTree", () => {
  it("keeps document order and caps the node count", () => {
    const elements = Array.from({ length: MAX_DOM_NODES + 20 }, (_, index) =>
      fakeElement({ runeId: `block_${index}`, runeKind: "block" }),
    );

    const nodes = inspectDomTree(fakeRoot(elements));

    expect(nodes).toHaveLength(MAX_DOM_NODES);
    expect(nodes[0].runeId).toBe("block_0");
    expect(nodes[MAX_DOM_NODES - 1].runeId).toBe(`block_${MAX_DOM_NODES - 1}`);
  });

  it("skips elements without a rune id", () => {
    const nodes = inspectDomTree(
      fakeRoot([
        fakeElement({ runeId: "shell_header", runeKind: "shell" }),
        fakeElement({ text: "plain" }),
      ]),
    );

    expect(nodes.map((node) => node.runeId)).toEqual(["shell_header"]);
  });
});

describe("formatDomSummary", () => {
  const nodes: DomNodeSummary[] = [
    {
      runeId: "shell_sidebar",
      kind: "shell",
      parentRuneId: null,
      label: "Navigation",
      rect: { x: 0, y: 0, w: 224, h: 720 },
      visible: true,
    },
    {
      runeId: "nav_alarms",
      kind: "nav",
      parentRuneId: "shell_sidebar",
      label: "Alarms",
      rect: { x: 8, y: 100, w: 208, h: 34 },
      visible: true,
    },
    {
      runeId: "block_alarms",
      kind: "block",
      parentRuneId: null,
      label: "",
      rect: { x: 240, y: 80, w: 600, h: 300 },
      visible: false,
    },
  ];

  it("renders a compact tree with nesting, geometry and labels", () => {
    const text = formatDomSummary(nodes);

    expect(text).toBe(
      [
        "LIVE DOM TREE (3 nodes, x,y,w,h in px):",
        '- shell_sidebar shell [0,0 224x720] "Navigation"',
        '- nav_alarms nav<shell_sidebar [8,100 208x34] "Alarms"',
        "- block_alarms block [240,80 600x300] (hidden)",
      ].join("\n"),
    );
  });

  it("stays small enough for the prompt budget", () => {
    const many: DomNodeSummary[] = Array.from({ length: 14 }, (_, index) => ({
      runeId: `block_panel_${index}`,
      kind: "block",
      parentRuneId: index % 2 === 0 ? null : "shell_sidebar",
      label: "Temperature last 60 minutes",
      rect: { x: 16 + index * 8, y: 72 + index * 4, w: 704, h: 336 },
      visible: true,
    }));

    const estimatedTokens = formatDomSummary(many).length / 4;

    expect(estimatedTokens).toBeLessThan(320);
  });

  it("handles an empty tree", () => {
    expect(formatDomSummary([])).toBe("LIVE DOM TREE: no registered rune nodes");
  });
});
