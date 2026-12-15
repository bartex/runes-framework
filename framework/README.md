# Runes Framework

The runtime half of Runes: a versioned Application Graph, a deterministic verifier, a SQLite
session store, and an HTTP API.

## Run it

```bash
npm install
npm run dev
```

Then `curl -s localhost:3000/api/session`. Every visitor gets an isolated session seeded with the
**Industrial Plant Ops** preset.

## Scripts

| Script               | What it does                       |
| -------------------- | ---------------------------------- |
| `npm run dev`        | Development server                 |
| `npm run build`      | Production build                   |
| `npm test`           | Vitest suite                       |
| `npm run typecheck`  | TypeScript, no emit                |
| `npm run lint`       | ESLint                             |
| `npm run format`     | Prettier                           |
| `npm run verify:cli` | Verify and apply a diff from stdin |

## Layers

```
src/lib/runes/     schema (Zod), integrity checks, engine (inspect, verify, apply, rollback, guards)
src/lib/cli/       stdin/stdout verifier used by the benchmark and the dataset pipeline
src/lib/db/        SQLite connection, graph version store, records, telemetry
src/lib/presets/   domain presets and their seed data
src/lib/server/    service layer used by the routes
src/lib/http/      session resolution and response helpers
src/app/api/       route handlers
scripts/           verify-cli entry point
```

`src/lib/runes` has no dependency on SQLite or HTTP, so the engine can be reused by the benchmark
and training pipeline.

## What the graph controls

The Application Graph is the whole application, not just the data model:

- `entities`, `relations`, `actions` with declarative backend guards
- `dashboardBlocks` on a 12-column grid, with a typed config per block type
- `theme`: colors, radius, density. `verify()` rejects a theme whose text drops below WCAG AA
  contrast on the background or surface
- `navigation`: brand title, sidebar visibility and position, items with icons and entity badges
- `surfaces`: overrides keyed by a registered rune id (`shell_sidebar`, `shell_header`, `nav_<id>`,
  `block_<id>`, `action_<id>`). `verify()` rejects ids that do not exist, so a model cannot
  hallucinate DOM

## Diffs

`inspect(graph, metrics?)` prints a compact snapshot: entities, relations, actions, blocks with
their config, a 2D canvas map with `next_free_y`, theme, navigation, the surface registry and the
known metric keys. It is what the model sees instead of the source tree.

An Atomic Graph Diff is a list of ops applied in order:

| Op                                                                        | Effect                                           |
| ------------------------------------------------------------------------- | ------------------------------------------------ |
| `add_entity`, `add_field`, `add_relation`, `add_action`, `add_guard`      | Extend the model                                 |
| `add_dashboard_block`, `update_dashboard_block`, `remove_dashboard_block` | Change the canvas                                |
| `update_theme`                                                            | Patch theme fields                               |
| `update_navigation`                                                       | Patch the shell, add, update or remove nav items |
| `update_surface`                                                          | Style one registered rune id                     |

`verify()` returns a named check per invariant: schema, unique ids, referential integrity, field
types, guard fields, theme, navigation, surfaces, layout, no data loss, reversibility.

## Backend guards

Actions carry declarative guards: `require_non_empty`, `forbid_when`, `numeric_compare`. There is
deliberately no separate `require_field` guard, so a small model has one obvious way to say "this
must be filled in".

Guards are enforced on every write path, not only on actions:

- `POST /api/actions/[actionId]` applies the action's guards plus any transition whose target state
  the write reaches
- `POST /api/records/[entityId]` applies the create actions of the entity
- a write that touches a field of an update action also has to pass that action's guards
- `forbid_when` looks at the record before the action and at the resulting state, except on the
  field the action itself sets

## Versions

Versions only grow. `apply` appends `vN+1`; `rollback` also appends a new version that carries the
target graph, so history stays linear, version numbers never collide and redo works by rolling
forward. Records of entities that the restored graph no longer has are pruned in the same
transaction. Adding a required field with a default backfills that default into existing records
atomically with the version insert.

## Session isolation

The `runes_session` cookie is the source of truth. In production the `x-runes-session` header is
ignored; outside production it is accepted for scripts and tests. Any value that is not a UUID is
discarded, so a forged header or cookie cannot reach another session. The session id is never
returned in a response body, the cookie is httpOnly, request bodies are capped at 256 KB and must be
sent as `application/json`.

## Verify from the command line

The CLI is the single source of truth for the benchmark and the dataset generator:

```bash
echo '{"graph": {...}, "diff": {...}, "metrics": ["temperature"], "records": []}' \
  | npm run --silent verify:cli
```

It prints `{ ok, verification, applied: { version, graph } }` and exits `0` when the diff verifies
and applies, `1` when `verify()` rejects it, `2` on invalid input.

## Environment

| Variable        | Default             | Purpose                           |
| --------------- | ------------------- | --------------------------------- |
| `RUNES_DB_PATH` | `data/runes.sqlite` | SQLite file. `:memory:` for tests |
