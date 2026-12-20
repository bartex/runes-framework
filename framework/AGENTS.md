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
- Cards use `--r-radius` (plus the `shadow-xs` from `cardClass`); small controls use
  `--r-radius-control`. No decorative accent lines.
- Build UI from the shadcn-style primitives in `src/components/ui/` (Button, Card, Badge, Input,
  Label, Select, Table, Dialog, AlertDialog, Tabs, Switch, Separator, Popover, Sheet). They are
  Tailwind utilities over the live `--r-*`/`--brand-*` tokens via the `@theme inline` colour
  aliases (`bg-surface`, `border-border`, `text-muted-foreground`, `bg-primary`, soft tones).
- `RunesBar.tsx` still uses the legacy classes in `globals.css` (`btn btn--primary |
  btn--ghost | btn--quiet | btn--sm`, `dot`, `num`, `popover`, `nav-item`, `scroll-thin`); keep
  them in sync with the Button primitive look.

## Shared helpers

- `src/lib/ui/cn.ts`: `cn` joins truthy class-name parts.
- `src/lib/ui/theme.ts`: `themeToCssVars`, `canvasRowHeight`, `prefersDarkScheme`, `humanize`,
  `SEVERITY_TONE`, `STATUS_TONE`, `seriesColor`.
- `src/lib/ui/records.ts`: `recordLabel`, `labelForRecordId` for showing a record by name.
- `src/lib/ui/record-view.ts`: `matchesAssetFilter` (timeseries `assetIds` match on id or name,
  case and punctuation ignored), `normalizeAssetKey`, `sortRecords` (entity table `sortBy`).
- `src/lib/ui/icons.ts`: `navIcon` maps a graph icon name to a lucide icon.
- `src/lib/ui/drafts.ts`: draft reducer and helpers for form state preservation.
- `src/lib/ui/dom-inspector.ts`: `inspectDomTree(root)` scans `[data-rune-id]` nodes and
  `formatDomSummary(nodes)` renders the compact `LIVE DOM TREE` prompt section.
- `src/lib/ui/preferences.ts`: localStorage booleans with a `useSyncExternalStore` subscription:
  auto-activate (`runes:auto-activate`) and voice input (`runes:voice-enabled`, default off).
  Also `runes:result-dismiss-sec` and the last 10 prompts (`runes:recent-prompts`).
- `src/lib/ui/voice.ts`: voice shortcut (`isVoiceShortcut`, `voiceShortcutLabel`), recorder MIME
  choice, capture failure messages and `requestTranscription` (POST `/api/transcribe`).
- `src/lib/ui/audio-capture.ts`: `startAudioCapture()` wraps getUserMedia + MediaRecorder +
  AnalyserNode levels; browser only.
- `src/lib/ui/voice.ts` also holds `silenceStep` (speech onset, 1.5 s silence auto-stop).
- `src/lib/ui/ideas.ts`: `buildDynamicIdeas` builds up to 4 prompts from the live graph,
  records and telemetry, per page (`activeView`), skipping recent prompts (offline: instant
  presets). `withIndefiniteArticle` picks a/an.
- `src/lib/server/transcribe-service.ts`: `transcribeAudio` forwards audio to the English-only
  Whisper endpoint at `RUNES_STT_BASE_URL`.
- `src/components/ui/card.tsx`: `cardClass` is the shared card surface for block surfaces.
- `src/components/runes/blocks/BlockHeader.tsx`: title, caption and aside of every block.
