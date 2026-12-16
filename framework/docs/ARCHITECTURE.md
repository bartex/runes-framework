# Runes Framework Architecture

This document describes the runtime contract that the model, the verifier and the UI share. The
source of truth is `src/lib/runes/schema.ts` (Zod) and `src/lib/runes/integrity.ts`.

## How one change flows

An operator types one sentence. Runes turns it into a new version of the app, or rejects it with a
named reason. Nothing is written to the database until `verify()` passes.

```mermaid
flowchart TD
    A["Operator types a change<br/><i>add work orders linked to alarms,<br/>require a root cause to close</i>"]
    B["Browser collects context<br/>live DOM tree + pinned rune id + selected record"]
    C["Server builds the snapshot<br/>inspect(graph) + metrics_live<br/>about 627 tokens"]
    D["Runes-1 model<br/>returns one Atomic Graph Diff (JSON)"]
    E{"verify()<br/>11 deterministic checks"}
    F["Rejected<br/>named check, code and message<br/>graph and data untouched"]
    G["Atomic apply in SQLite<br/>graph v1 becomes v2<br/>defaults backfilled in the same transaction"]
    H["UI re-renders from the new graph<br/>open form drafts are kept"]
    I["One-click rollback<br/>appends v3 equal to v1"]

    A --> B --> C --> D --> E
    E -- fail --> F
    F -. fix the request .-> A
    E -- pass --> G --> H
    H -. operator changes their mind .-> I
    I --> H
```

## Where each part runs

```mermaid
flowchart LR
    subgraph Browser["Browser (Next.js client)"]
        UI["RunesShell<br/>Header, SideNav, DashboardCanvas"]
        Bar["RunesBar<br/>request, verify result, activate"]
        DOM["DOM scanner<br/>[data-rune-id] nodes"]
        Drafts["Draft reducer<br/>form state above the renderer"]
    end

    subgraph Server["Server (Next.js route handlers)"]
        API["/api/compile, /api/graph/*,<br/>/api/records, /api/actions"]
        Engine["Runes engine<br/>inspect, verify, apply, rollback"]
        Guards["Guard engine<br/>enforced on every write"]
        Router["Model router<br/>Fireworks or self-hosted"]
    end

    subgraph Store["SQLite (one file, WAL)"]
        Sessions["sessions"]
        Versions["graph_versions<br/>append-only"]
        Records["records + telemetry<br/>scoped by session_id"]
    end

    Model["Runes-1<br/>Fireworks SMI or vLLM"]

    Bar --> API
    DOM --> API
    UI --> API
    API --> Engine
    API --> Guards
    API --> Router --> Model
    Engine --> Versions
    Guards --> Records
    API --> Sessions
    Drafts --> UI
```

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

Muse Glimmer is called with `reasoning_effort: "low"`, so it answers with the diff directly.
`<think>` blocks are stripped before JSON parsing.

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

History is append-only with `UNIQUE(session_id, version)`. Apply inserts `vN+1`. Rollback inserts
a new version carrying the target graph, so redo works by rolling forward again. In the same
transaction, apply backfills new required defaults into existing records and rollback prunes
records of entities the restored graph no longer has. Every graph endpoint accepts
`expectedVersion` and answers 409 with `details.currentVersion` when it is stale.

## SQLite session isolation

Each visitor gets a random UUID in an httpOnly `runes_session` cookie. Every table is keyed by
`session_id`; reset deletes and reseeds one session only. In production the `x-runes-session`
header is ignored. Request bodies are capped at 256 KB and must be JSON. SQLite runs in WAL mode
with a 5 second busy timeout.

## Model router

`RUNES_MODEL_BASE_URL` decides the hosting mode:

| Mode             | When                                  | Live compile                                                  |
| ---------------- | ------------------------------------- | ------------------------------------------------------------- |
| `fireworks`      | `https` Fireworks host and an API key | Yes                                                           |
| `self-hosted`    | Any other base URL                    | Yes, no key needed; `Authorization` sent only if a key is set |
| `offline-preset` | `https` Fireworks host without a key  | No, four labelled demo presets                                |

Key rules, enforced in `resolveModelRouterConfig`:

- `FIREWORKS_API_KEY` is read only when the base URL is an `https` Fireworks host. A self-hosted
  endpoint never receives it, even when it is set.
- A self-hosted endpoint uses `RUNES_MODEL_API_KEY` if one is set, and no key otherwise.
- A Fireworks host over plain `http` counts as self-hosted, so a key never travels in clear text.
- Trailing slashes are stripped from the base URL; a trailing dot on the host is accepted.

Live compiles are rate limited per session (20 per 10 minutes, 2 concurrent) plus a global cap,
answer 429 with `Retry-After`, time out after 25 seconds and never forward the provider's raw error
body to the client.
