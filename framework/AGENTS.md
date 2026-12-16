<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->

## UI rules

- Light theme by default. Every colour comes from `graph.theme` through the `--r-*` CSS variables
  set by `themeToCssVars`, so `update_theme` repaints the whole app. Never hardcode colours.
- Text is ink (`--r-text`). Build hierarchy with size and weight; `--r-text-muted` is only for
  axis ticks, placeholders and quiet helper labels. Status uses a coloured dot next to black text.
- Field names are sentence case `text-xs`, values bold. Full labels, no abbreviations.
- Panels use `.panel` and `--r-radius`; small controls use `--r-radius-control`. No decorative
  accent lines.
- Reuse the classes in `globals.css`: `btn btn--primary | btn--ghost | btn--quiet | btn--sm`,
  `input`, `field-label`, `chip`, `tag`, `dot`, `data-table`, `nav-item`, `popover`, `num`.

## Shared helpers

- `src/lib/ui/theme.ts`: `themeToCssVars`, `canvasRowHeight`, `prefersDarkScheme`, `humanize`,
  `SEVERITY_TONE`, `STATUS_TONE`, `seriesColor`.
- `src/lib/ui/records.ts`: `recordLabel`, `labelForRecordId` for showing a record by name.
- `src/lib/ui/icons.ts`: `navIcon` maps a graph icon name to a lucide icon.
- `src/lib/ui/drafts.ts`: draft reducer and helpers for form state preservation.
- `src/lib/ui/dom-inspector.ts`: `inspectDomTree(root)` scans `[data-rune-id]` nodes and
  `formatDomSummary(nodes)` renders the compact `LIVE DOM TREE` prompt section.
- `src/components/runes/blocks/BlockHeader.tsx`: title, caption and aside of every block.
