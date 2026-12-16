export interface DomRectSummary {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface DomNodeSummary {
  runeId: string;
  kind: string;
  parentRuneId: string | null;
  label: string;
  rect: DomRectSummary;
  visible: boolean;
}

export interface DomElementLike {
  dataset: { runeId?: string; runeKind?: string };
  parentElement: DomElementLike | null;
  textContent: string | null;
  getAttribute: (name: string) => string | null;
  getBoundingClientRect: () => {
    left: number;
    top: number;
    width: number;
    height: number;
  };
}

export interface DomRootLike {
  querySelectorAll: (selector: string) => {
    readonly length: number;
    readonly [index: number]: DomElementLike;
  };
}

export const MAX_DOM_NODES = 80;
export const MAX_LABEL_LENGTH = 48;
const UNKNOWN_KIND = "unknown";

function collapseWhitespace(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function labelOf(element: DomElementLike): string {
  const candidates = [
    element.textContent ?? "",
    element.getAttribute("aria-label") ?? "",
    element.getAttribute("title") ?? "",
  ];
  const source = candidates.find((candidate) => collapseWhitespace(candidate).length > 0) ?? "";
  const label = collapseWhitespace(source);

  if (label.length <= MAX_LABEL_LENGTH) {
    return label;
  }

  return label.slice(0, MAX_LABEL_LENGTH).trimEnd();
}

function parentRuneIdOf(element: DomElementLike): string | null {
  let current = element.parentElement;

  while (current !== null) {
    const runeId = current.dataset.runeId;

    if (typeof runeId === "string" && runeId.length > 0) {
      return runeId;
    }

    current = current.parentElement;
  }

  return null;
}

function isRendered(element: DomElementLike, rect: DomRectSummary): boolean {
  if (rect.w === 0 || rect.h === 0) {
    return false;
  }

  if (typeof getComputedStyle !== "function") {
    return true;
  }

  const style = getComputedStyle(element as unknown as Element);

  return style.display !== "none" && style.visibility !== "hidden";
}

export function summarizeDomNode(element: DomElementLike): DomNodeSummary | null {
  const runeId = element.dataset.runeId;

  if (typeof runeId !== "string" || runeId.length === 0) {
    return null;
  }

  const bounds = element.getBoundingClientRect();
  const rect: DomRectSummary = {
    x: Math.round(bounds.left),
    y: Math.round(bounds.top),
    w: Math.round(bounds.width),
    h: Math.round(bounds.height),
  };

  return {
    runeId,
    kind: element.dataset.runeKind ?? UNKNOWN_KIND,
    parentRuneId: parentRuneIdOf(element),
    label: labelOf(element),
    rect,
    visible: isRendered(element, rect),
  };
}

export function inspectDomTree(root: DomRootLike): DomNodeSummary[] {
  const elements = root.querySelectorAll("[data-rune-id]");
  const nodes: DomNodeSummary[] = [];
  const count = Math.min(elements.length, MAX_DOM_NODES);

  for (let index = 0; index < count; index += 1) {
    const summary = summarizeDomNode(elements[index]);

    if (summary !== null) {
      nodes.push(summary);
    }
  }

  return nodes;
}

function formatRect(rect: DomRectSummary): string {
  return `[${rect.x},${rect.y} ${rect.w}x${rect.h}]`;
}

function formatNode(node: DomNodeSummary): string {
  const parent = node.parentRuneId === null ? "" : `<${node.parentRuneId}`;
  const hidden = node.visible ? "" : " (hidden)";
  const label = node.label.length === 0 ? "" : ` "${node.label}"`;

  return `- ${node.runeId} ${node.kind}${parent} ${formatRect(node.rect)}${hidden}${label}`;
}

export function formatDomSummary(nodes: readonly DomNodeSummary[]): string {
  if (nodes.length === 0) {
    return "LIVE DOM TREE: no registered rune nodes";
  }

  const header = `LIVE DOM TREE (${nodes.length} nodes, x,y,w,h in px):`;
  const lines = nodes.map(formatNode);

  return [header, ...lines].join("\n");
}
