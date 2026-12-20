---
title: Architecture
description: Runtime contract shared by the model, the verifier, the UI and the database.
---

# Runes Framework Architecture

This document describes the runtime contract that the model, the verifier and the UI share. The
source of truth is `src/lib/runes/schema.ts` (Zod) and `src/lib/runes/integrity.ts`.

## How one change flows

An operator types one sentence. Runes turns it into a new version of the app, or rejects it with a
named reason. Nothing is written to the database until `verify()` passes.

<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 760 700" width="760" role="img" aria-label="How one change flows: user request, live context, inspect snapshot, Runes-1 model, Atomic Graph Diff, verify, atomic apply as a new version, one-click rollback" style="max-width:100%;height:auto">
<defs>
<marker id="flow-green" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M1 1 9 5 1 9Z" fill="#14532D"/></marker>
<marker id="flow-sage" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M1 1 9 5 1 9Z" fill="#7FAE92"/></marker>
</defs>
<rect x="0" y="0" width="760" height="700" rx="12" fill="#F1F2EF"/>
<rect x="110" y="24" width="360" height="60" rx="12" fill="#FFFFFF" stroke="#DCE0DA" stroke-width="1"/>
<text x="126" y="44" font-family="Geist, system-ui, sans-serif" font-size="11" fill="#5A625C">user request</text>
<text x="126" y="66" font-family="Geist, system-ui, sans-serif" font-size="13" fill="#0B0F0D">one sentence in the bar at the bottom</text>
<rect x="110" y="116" width="360" height="80" rx="12" fill="#FFFFFF" stroke="#DCE0DA" stroke-width="1"/>
<text x="126" y="136" font-family="Geist, system-ui, sans-serif" font-size="11" fill="#5A625C">live context</text>
<text x="126" y="158" font-family="Geist, system-ui, sans-serif" font-size="13" fill="#0B0F0D">live DOM tree + 12-column canvas</text>
<text x="126" y="178" font-family="Geist, system-ui, sans-serif" font-size="13" fill="#0B0F0D">live telemetry: latest metric values</text>
<rect x="110" y="228" width="360" height="60" rx="12" fill="#FFFFFF" stroke="#DCE0DA" stroke-width="1"/>
<text x="126" y="248" font-family="'Geist Mono', ui-monospace, monospace" font-size="12" fill="#0B0F0D">inspect()</text>
<text x="126" y="270" font-family="Geist, system-ui, sans-serif" font-size="13" fill="#0B0F0D">compact snapshot of the graph + metrics_live</text>
<rect x="110" y="320" width="360" height="60" rx="12" fill="#FFFFFF" stroke="#DCE0DA" stroke-width="1"/>
<text x="126" y="340" font-family="Geist, system-ui, sans-serif" font-size="12" fill="#0B0F0D">Runes-1 model</text>
<text x="126" y="362" font-family="Geist, system-ui, sans-serif" font-size="13" fill="#0B0F0D">returns one Atomic Graph Diff (JSON)</text>
<rect x="110" y="412" width="360" height="60" rx="12" fill="#FFFFFF" stroke="#14532D" stroke-width="1.2"/>
<text x="126" y="432" font-family="'Geist Mono', ui-monospace, monospace" font-size="12" fill="#0B0F0D">verify()</text>
<text x="126" y="454" font-family="Geist, system-ui, sans-serif" font-size="13" fill="#0B0F0D">11 deterministic checks, in process, no model</text>
<rect x="530" y="408" width="200" height="76" rx="12" fill="#FFFFFF" stroke="#DCE0DA" stroke-width="1"/>
<text x="546" y="428" font-family="Geist, system-ui, sans-serif" font-size="12" fill="#0B0F0D">named failure</text>
<text x="546" y="448" font-family="Geist, system-ui, sans-serif" font-size="11" fill="#0B0F0D">check + code + op index</text>
<text x="546" y="466" font-family="Geist, system-ui, sans-serif" font-size="11" fill="#5A625C">graph and data unchanged</text>
<rect x="110" y="504" width="360" height="72" rx="12" fill="#FFFFFF" stroke="#DCE0DA" stroke-width="1"/>
<text x="126" y="526" font-family="Geist, system-ui, sans-serif" font-size="12" fill="#0B0F0D">atomic apply as <tspan font-family="'Geist Mono', ui-monospace, monospace">vN+1</tspan></text>
<text x="126" y="548" font-family="Geist, system-ui, sans-serif" font-size="13" fill="#0B0F0D">one SQLite transaction, defaults backfilled</text>
<text x="126" y="566" font-family="Geist, system-ui, sans-serif" font-size="13" fill="#0B0F0D">open form drafts kept</text>
<rect x="110" y="608" width="360" height="60" rx="12" fill="#FFFFFF" stroke="#DCE0DA" stroke-width="1"/>
<text x="126" y="630" font-family="Geist, system-ui, sans-serif" font-size="12" fill="#0B0F0D">one-click rollback</text>
<text x="126" y="650" font-family="Geist, system-ui, sans-serif" font-size="13" fill="#0B0F0D">restores <tspan font-family="'Geist Mono', ui-monospace, monospace">vN</tspan> and discards newer versions</text>
<path d="M290 84 V112" fill="none" stroke="#14532D" stroke-width="1.8" marker-end="url(#flow-green)"/>
<path d="M290 196 V224" fill="none" stroke="#14532D" stroke-width="1.8" marker-end="url(#flow-green)"/>
<path d="M290 288 V316" fill="none" stroke="#14532D" stroke-width="1.8" marker-end="url(#flow-green)"/>
<path d="M290 380 V408" fill="none" stroke="#14532D" stroke-width="1.8" marker-end="url(#flow-green)"/>
<path d="M290 472 V500" fill="none" stroke="#14532D" stroke-width="1.8" marker-end="url(#flow-green)"/>
<path d="M290 576 V604" fill="none" stroke="#14532D" stroke-width="1.8" marker-end="url(#flow-green)"/>
<text x="300" y="492" font-family="Geist, system-ui, sans-serif" font-size="11" fill="#5A625C">pass</text>
<path d="M470 442 H526" fill="none" stroke="#7FAE92" stroke-width="1.8" marker-end="url(#flow-sage)"/>
<text x="484" y="434" font-family="Geist, system-ui, sans-serif" font-size="11" fill="#5A625C">fail</text>
<path d="M630 408 V54 H474" fill="none" stroke="#7FAE92" stroke-width="1.6" stroke-dasharray="5 4" marker-end="url(#flow-sage)"/>
<text x="638" y="232" font-family="Geist, system-ui, sans-serif" font-size="11" fill="#5A625C">fix the</text>
<text x="638" y="246" font-family="Geist, system-ui, sans-serif" font-size="11" fill="#5A625C">request</text>
</svg>

## Where each part runs

<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 760 332" width="760" role="img" aria-label="Where each part runs: browser, server, SQLite and the model" style="max-width:100%;height:auto">
<defs>
<marker id="map-green" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M1 1 9 5 1 9Z" fill="#14532D"/></marker>
</defs>
<rect x="0" y="0" width="760" height="332" rx="12" fill="#F1F2EF"/>
<rect x="24" y="24" width="176" height="284" rx="12" fill="#FFFFFF" stroke="#DCE0DA" stroke-width="1"/>
<text x="40" y="48" font-family="Geist, system-ui, sans-serif" font-size="11" fill="#5A625C">browser</text>
<rect x="40" y="64" width="144" height="56" rx="12" fill="#FFFFFF" stroke="#DCE0DA" stroke-width="1"/>
<text x="52" y="84" font-family="Geist, system-ui, sans-serif" font-size="12" fill="#0B0F0D">shell + panel</text>
<text x="52" y="102" font-family="Geist, system-ui, sans-serif" font-size="11" fill="#5A625C">header, sidebar, bar</text>
<rect x="40" y="132" width="144" height="56" rx="12" fill="#FFFFFF" stroke="#DCE0DA" stroke-width="1"/>
<text x="52" y="152" font-family="Geist, system-ui, sans-serif" font-size="12" fill="#0B0F0D">DOM scanner</text>
<text x="52" y="170" font-family="'Geist Mono', ui-monospace, monospace" font-size="10" fill="#5A625C">[data-rune-id]</text>
<rect x="40" y="200" width="144" height="56" rx="12" fill="#FFFFFF" stroke="#DCE0DA" stroke-width="1"/>
<text x="52" y="220" font-family="Geist, system-ui, sans-serif" font-size="12" fill="#0B0F0D">form drafts</text>
<text x="52" y="238" font-family="Geist, system-ui, sans-serif" font-size="11" fill="#5A625C">above the renderer</text>
<rect x="236" y="24" width="264" height="284" rx="12" fill="#FFFFFF" stroke="#DCE0DA" stroke-width="1"/>
<text x="252" y="48" font-family="Geist, system-ui, sans-serif" font-size="11" fill="#5A625C">server</text>
<rect x="252" y="64" width="232" height="56" rx="12" fill="#FFFFFF" stroke="#DCE0DA" stroke-width="1"/>
<text x="264" y="84" font-family="Geist, system-ui, sans-serif" font-size="12" fill="#0B0F0D">API routes</text>
<text x="264" y="102" font-family="'Geist Mono', ui-monospace, monospace" font-size="10" fill="#5A625C">/api/compile, /api/graph/*</text>
<rect x="252" y="132" width="232" height="56" rx="12" fill="#FFFFFF" stroke="#DCE0DA" stroke-width="1"/>
<text x="264" y="152" font-family="Geist, system-ui, sans-serif" font-size="12" fill="#0B0F0D">engine + guards</text>
<text x="264" y="170" font-family="'Geist Mono', ui-monospace, monospace" font-size="10" fill="#5A625C">inspect, verify, apply, rollback</text>
<rect x="252" y="200" width="232" height="56" rx="12" fill="#FFFFFF" stroke="#DCE0DA" stroke-width="1"/>
<text x="264" y="220" font-family="Geist, system-ui, sans-serif" font-size="12" fill="#0B0F0D">model router</text>
<text x="264" y="238" font-family="Geist, system-ui, sans-serif" font-size="11" fill="#5A625C">one OpenAI-compatible client</text>
<rect x="536" y="24" width="200" height="156" rx="12" fill="#FFFFFF" stroke="#DCE0DA" stroke-width="1"/>
<text x="552" y="48" font-family="'Geist Mono', ui-monospace, monospace" font-size="11" fill="#5A625C">SQLite</text>
<rect x="552" y="64" width="168" height="46" rx="12" fill="#FFFFFF" stroke="#DCE0DA" stroke-width="1"/>
<text x="564" y="82" font-family="Geist, system-ui, sans-serif" font-size="12" fill="#0B0F0D">sessions + records</text>
<text x="564" y="98" font-family="Geist, system-ui, sans-serif" font-size="11" fill="#5A625C">scoped by session_id</text>
<rect x="552" y="120" width="168" height="46" rx="12" fill="#FFFFFF" stroke="#DCE0DA" stroke-width="1"/>
<text x="564" y="138" font-family="Geist, system-ui, sans-serif" font-size="12" fill="#0B0F0D">graph_versions</text>
<text x="564" y="154" font-family="Geist, system-ui, sans-serif" font-size="11" fill="#5A625C">one row per version</text>
<rect x="536" y="196" width="200" height="112" rx="12" fill="#FFFFFF" stroke="#DCE0DA" stroke-width="1"/>
<text x="552" y="220" font-family="Geist, system-ui, sans-serif" font-size="11" fill="#5A625C">model</text>
<rect x="552" y="232" width="168" height="60" rx="12" fill="#FFFFFF" stroke="#DCE0DA" stroke-width="1"/>
<text x="564" y="252" font-family="Geist, system-ui, sans-serif" font-size="12" fill="#0B0F0D">Runes-1</text>
<text x="564" y="270" font-family="Geist, system-ui, sans-serif" font-size="11" fill="#5A625C">hosted provider or</text>
<text x="564" y="284" font-family="Geist, system-ui, sans-serif" font-size="11" fill="#5A625C">self-hosted server</text>
<path d="M200 150 H232" fill="none" stroke="#14532D" stroke-width="1.8" marker-end="url(#map-green)"/>
<text x="218" y="142" font-family="Geist, system-ui, sans-serif" font-size="10" fill="#5A625C" text-anchor="middle">HTTP</text>
<path d="M500 120 H532" fill="none" stroke="#14532D" stroke-width="1.8" marker-end="url(#map-green)"/>
<text x="518" y="112" font-family="Geist, system-ui, sans-serif" font-size="10" fill="#5A625C" text-anchor="middle">SQL</text>
<path d="M500 262 H532" fill="none" stroke="#14532D" stroke-width="1.8" marker-end="url(#map-green)"/>
<text x="518" y="254" font-family="Geist, system-ui, sans-serif" font-size="10" fill="#5A625C" text-anchor="middle">chat</text>
</svg>

## Application Graph

One JSON document per version describes the whole application:

| Section           | Holds                                                                              |
| ----------------- | ---------------------------------------------------------------------------------- |
| `entities`        | Typed fields: `string`, `number`, `boolean`, `enum`, `datetime`, `reference`       |
| `relations`       | A reference field on one entity pointing at another, `many_to_one` or `one_to_one` |
| `actions`         | `create`, `update` or `transition` with declarative guards                         |
| `dashboardBlocks` | Five block types on a 12-column grid, typed `config` per type                      |
| `theme`           | Ten colours, radius, density                                                       |
| `navigation`      | Brand title, sidebar visibility and position, items with icons and badges          |
| `surfaces`        | Style overrides keyed by registered rune id                                        |

Objects are `strictObject`: an unknown key is a schema error, so a model cannot smuggle fields in.

## Atomic Graph Diff

A diff is `{ summary, ops[] }` with 1 to 50 ops. There are 11 op types:

| Op                       | Effect                                              |
| ------------------------ | --------------------------------------------------- |
| `add_entity`             | New entity with fields                              |
| `add_field`              | New field on an existing entity                     |
| `add_relation`           | New relation between two entities                   |
| `add_action`             | New action with optional guards                     |
| `add_guard`              | Extra guard on an existing action                   |
| `add_dashboard_block`    | New block on the canvas                             |
| `update_dashboard_block` | Change title, source, position or config of a block |
| `remove_dashboard_block` | Remove a block; its data stays                      |
| `update_theme`           | Partial theme patch                                 |
| `update_navigation`      | Brand, sidebar, and add, update or remove nav items |
| `update_surface`         | Style one registered rune id                        |

Ops are checked and applied in order on a copy of the graph, so `add_relation` before its
`add_entity` fails with the op index. The input graph is never mutated.

## verify()

`verify(graph, diff, records?, metrics?)` is deterministic and in-process. It returns
`{ ok, checks, errors, warnings }`. Each error carries the check name, a code and a message. Where it
comes from decides the rest:

- an error raised while checking one op also carries `opIndex` and a path such as `ops[2].block`,
- an error from the final whole-graph pass (for example a block overlap after all moves) carries a
  graph path such as `dashboardBlocks[1]` and no `opIndex`,
- a schema error carries the path inside the diff, and a `reversible` error carries neither.

There are 11 named checks:

| Check                   | Guarantees                                                                         |
| ----------------------- | ---------------------------------------------------------------------------------- |
| `schema`                | The diff parses; on failure every later check is reported as skipped               |
| `unique_ids`            | No duplicate entity, field, relation, action, block or nav item ids                |
| `referential_integrity` | Relations, actions, blocks and forms point at things that exist; metrics are known |
| `field_types`           | Enum values, defaults and transition targets fit their field types                 |
| `guard_fields`          | Guards use existing fields of the right type and comparable values                 |
| `theme`                 | `text` and `textMuted` keep WCAG AA contrast on background and surface             |
| `navigation`            | Nav items point at existing entities; badges are consistent                        |
| `surfaces`              | Overrides only target registered rune ids                                          |
| `layout`                | Blocks fit the 12 columns and do not overlap, checked on the final state           |
| `no_data_loss`          | A required field added to an entity with records has a non-empty default           |
| `reversible`            | No existing field, relation or action is dropped or retyped                        |

Layout is checked on the final state of the transaction, so swapping two blocks in one diff passes
while a move into an occupied cell fails. That failure is reported with `path: "dashboardBlocks[i]"`
of the block that collides, not with the index of the op that moved it.

## DOM Surface Registry

`<RuneSurface runeId kind>` renders `data-rune-id` and `data-rune-kind` and applies
`graph.surfaces[runeId]`. Registered ids are derived from the graph: `shell_sidebar`,
`shell_header`, `nav_<id>`, `block_<id>` and `action_<id>`. `update_surface` with any other id
fails the `surfaces` check, so a model cannot invent DOM.

Before each compile the browser scans `[data-rune-id]` nodes (`inspectDomTree`) and sends up to 80
of them with parent, label and rounded screen rectangle. The server adds them to the prompt as
`live_dom_tree`.

## Model context

The model receives, as one JSON user message:

- `graph`: `inspect(graph, metrics)` plus a `metrics_live:` section with the latest value per
  metric, the asset, the threshold state and the blocks that show it,
- `active_context`: the pinned rune id, the selected record and its entity,
- `live_dom_tree`: when the browser sent it,
- `request`: the operator's words.

When the model id contains `muse-glimmer`, the router sends `reasoning_effort: "low"`, so the
model answers with the diff directly. `<think>` blocks are stripped before JSON parsing.

## Backend Guard Engine

Guards are data, not code: `require_non_empty`, `forbid_when`, `numeric_compare`. Every write path
enforces them:

- an action runs its own guards,
- `POST /api/records/[entityId]` runs the entity's `create` action guards,
- a write that touches a field of an `update` action runs that action's guards,
- a write that reaches the target state of a `transition` runs that transition's guards, so
  `status: "closed"` cannot bypass the root cause guard.

`forbid_when` checks the state before the write and the state after it, except on the field the
action itself sets. Violations return 422 with the guard's message and field, which the UI shows
next to the input.

## Versions and rollback

History holds one row per version with `UNIQUE(session_id, version)`. Apply inserts `vN+1`. Rollback
restores the target graph and, in the same transaction, deletes every version newer than the
target (`DELETE FROM graph_versions WHERE session_id = ? AND version > ?`). Rollback is not a new
version: rolling back to v1 from v2 leaves v1 as the current version and v2 is gone. In the same
transaction, apply backfills new required defaults into existing records and rollback prunes
records of entities the restored graph no longer has. Every graph endpoint accepts
`expectedVersion` and answers 409 with `details.currentVersion` when it is stale.

<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 760 180" width="760" role="img" aria-label="Versions flow: apply diff creates v2 from v1, rollback to v1 restores v1 and deletes v2" style="max-width:100%;height:auto">
<defs>
<marker id="ver-green" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M1 1 9 5 1 9Z" fill="#14532D"/></marker>
</defs>
<rect x="0" y="0" width="760" height="180" rx="12" fill="#F1F2EF"/>
<rect x="90" y="30" width="180" height="76" rx="12" fill="#FFFFFF" stroke="#14532D" stroke-width="1.2"/>
<text x="106" y="56" font-family="'Geist Mono', ui-monospace, monospace" font-size="14" fill="#0B0F0D">v1 live</text>
<text x="106" y="78" font-family="Geist, system-ui, sans-serif" font-size="11" fill="#5A625C">seed graph</text>
<rect x="490" y="30" width="180" height="76" rx="12" fill="#FFFFFF" stroke="#DCE0DA" stroke-width="1"/>
<text x="506" y="56" font-family="'Geist Mono', ui-monospace, monospace" font-size="14" fill="#0B0F0D">v2</text>
<text x="506" y="78" font-family="Geist, system-ui, sans-serif" font-size="11" fill="#5A625C">Work Orders module</text>
<path d="M274 68 H486" fill="none" stroke="#14532D" stroke-width="1.8" marker-end="url(#ver-green)"/>
<text x="380" y="58" font-family="Geist, system-ui, sans-serif" font-size="11" fill="#5A625C" text-anchor="middle">apply diff</text>
<path d="M490 126 H274" fill="none" stroke="#14532D" stroke-width="1.8" marker-end="url(#ver-green)"/>
<text x="380" y="118" font-family="Geist, system-ui, sans-serif" font-size="11" fill="#5A625C" text-anchor="middle">roll back to v1</text>
<text x="380" y="158" font-family="Geist, system-ui, sans-serif" font-size="11" fill="#5A625C" text-anchor="middle">rollback restores the target and deletes newer versions from the history</text>
</svg>

## SQLite session isolation

Each visitor gets a random UUID in an httpOnly `runes_session` cookie. Every table is keyed by
`session_id`; reset deletes and reseeds one session only. In production the `x-runes-session`
header is ignored. Request bodies are capped at 256 KB and must be JSON. SQLite runs in WAL mode
with a 5 second busy timeout.

## Model router

`RUNES_MODEL_BASE_URL` decides the hosting mode:

| Mode             | When                                        | Live compile                                                  |
| ---------------- | ------------------------------------------- | ------------------------------------------------------------- |
| hosted provider  | Default hosted host over `https` and a key | Yes                                                           |
| `self-hosted`    | Any other base URL                          | Yes, no key needed; `Authorization` sent only if a key is set |
| `offline-preset` | Default hosted host without a key           | No, four labelled demo presets                                |

Key rules, enforced in `resolveModelRouterConfig`:

- The provider API key is read only when the base URL is the default hosted endpoint over `https`.
  A self-hosted endpoint never receives it, even when it is set.
- A self-hosted endpoint uses `RUNES_MODEL_API_KEY` if one is set, and no key otherwise.
- The default hosted host over plain `http` counts as self-hosted, so a key never travels in clear
  text.
- Trailing slashes are stripped from the base URL; a trailing dot on the host is accepted.

Live compiles are rate limited per session (20 per 10 minutes, 2 concurrent) plus a global cap,
answer 429 with `Retry-After`, time out after 25 seconds and never forward the provider's raw error
body to the client.
