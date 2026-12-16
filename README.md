# Runes

**Change a running industrial app by describing the change. No code edits, no redeploy, no lost
form state, one-click rollback.**

An operator watches a turbine temperature spike past its limit. They type _"add work orders linked
to alarms, require a root cause before closing"_. Moments later the module is live: a new
entity, a relation to the alarm, a backend guard that rejects closing without a root cause, a
table, a form and a navigation entry. The half-written form the operator had open is still there.
One click takes it all back.

## The idea

Runes keeps the whole application in a versioned **Application Graph**: entities, relations,
actions with backend guards, dashboard blocks on a 12-column canvas, theme, navigation and every
registered DOM surface. The Runes model never writes source code. It emits one **Atomic
Graph Diff**. A deterministic verifier decides whether that diff is safe. The runtime activates it
as the next graph version.

```
  Live DOM tree + 12-col canvas + live telemetry
                    │
                    ▼
              inspect(graph)             compact snapshot, ~627 tokens
                    │                    (measured on v1, ~2.5 KB)
                    ▼
     Runes model                          Muse Glimmer 30B + Runes LoRA,
     (one JSON Atomic Graph Diff)         on Fireworks SMI or self-hosted vLLM
                    │
                    ▼
            runes.verify()                deterministic, in-process, no model in the loop
                    │   ✗ named check + message → back to the model or the operator
                    ▼   ✓
     Atomic SQLite apply (vN → vN+1)      one transaction, defaults backfilled
     + Form State Preservation            drafts live above the renderer
                    │
                    ▼
          1-click rollback (vN+2 = vN)    append-only history, redo works
```

## Why not the alternatives

|                                                 | How it changes an app                          | What breaks                                                       |
| ----------------------------------------------- | ---------------------------------------------- | ----------------------------------------------------------------- |
| Coding agents                                   | Edit tens of files, rebuild, redeploy          | Minutes per change, risky, interrupts users, loses form state     |
| Generative UI (`vercel-labs/json-render`, A2UI) | Renders a one-off component from a prompt      | Ephemeral: no persistent entities, no backend guards, no versions |
| Observability copilots (Grafana `o11y-1-flash`) | Edits queries and panels through tools         | Read-only: cannot add data, relations, actions or guards          |
| **Runes**                                       | One verified atomic diff to a persistent graph | Scope is bounded by the graph contract, by design                 |

## What the model can change

11 atomic operations, applied in order inside one transaction:

| Area       | Operations                                                                        |
| ---------- | --------------------------------------------------------------------------------- |
| Data model | `add_entity`, `add_field`, `add_relation`                                         |
| Behaviour  | `add_action`, `add_guard` (`require_non_empty`, `forbid_when`, `numeric_compare`) |
| Canvas     | `add_dashboard_block`, `update_dashboard_block`, `remove_dashboard_block`         |
| Shell      | `update_theme`, `update_navigation`, `update_surface`                             |

`verify()` returns a pass or fail for 11 named checks: schema, unique ids, referential integrity,
field types, guard fields, theme (WCAG AA contrast), navigation, surfaces (no hallucinated DOM ids),
layout (12-column fit, no overlap on the final state), no data loss and reversibility. Details are
in [`framework/docs/ARCHITECTURE.md`](framework/docs/ARCHITECTURE.md).

## Modifiable component catalog and Next.js integration

Every visible part of the app is a registered surface the graph can address. The renderer is a
small set of predefined components that read the graph; nothing is generated as code.

```tsx
<RunesProvider value={runtime}>
  <Header /> {/* shell_header */}
  <SideNav /> {/* shell_sidebar, nav_<id> */}
  <DashboardCanvas>
    {" "}
    {/* 12-column grid from graph.dashboardBlocks */}
    <RuneSurface runeId="block_temperature_trend" kind="block">
      <TimeseriesBlock block={block} />
    </RuneSurface>
  </DashboardCanvas>
  <RunesBar /> {/* inspect → compile → verify → activate */}
</RunesProvider>
```

| Component          | Graph source                                   | What it renders                                             |
| ------------------ | ---------------------------------------------- | ----------------------------------------------------------- |
| `TimeseriesBlock`  | `metricKey`, `config.threshold`, `config.unit` | SVG trend, limit line, breach points, tooltip               |
| `KpiBlock`         | `aggregate` over records or telemetry          | Big number with caption                                     |
| `AlarmTableBlock`  | alarm entity + transition actions              | Severity, value vs limit, inline actions                    |
| `EntityTableBlock` | any entity + relations + actions               | Records, references by name, action modal with guard errors |
| `ActionFormBlock`  | one action                                     | Typed form; drafts survive graph changes                    |

`<RuneSurface>` writes `data-rune-id` and `data-rune-kind` into the DOM and applies
`graph.surfaces[runeId]` live (label, accent, background, hidden, emphasis). Inspect mode pins any
surface into the prompt context. Before each run the live DOM tree, with real screen geometry, is
sent to the model next to the graph snapshot.

## Dual hosting

|               | Fireworks cloud (default)               | Self-hosted edge                                                |
| ------------- | --------------------------------------- | --------------------------------------------------------------- |
| Model         | Muse Glimmer 30B + Runes LoRA (rank 16) | Muse Glimmer 30B + the same PEFT LoRA adapter                   |
| Serving       | Fireworks SMI, no idle GPU cost         | vLLM with `--enable-lora`, or SGLang                            |
| Config        | `FIREWORKS_API_KEY`                     | `RUNES_MODEL_BASE_URL=http://localhost:8000/v1`, **no API key** |
| Header status | Fireworks SMI                           | Self-hosted SLM                                                 |

`FIREWORKS_API_KEY` is only ever sent to an `https` Fireworks host. A self-hosted endpoint never
receives it. Without a key on the default endpoint the app runs in a clearly labelled offline demo
mode with four presets. The training and serving guide lives in [`model/README.md`](model/README.md).

## Why LoRA rank 16

The model has to learn a narrow, strict output, not new knowledge:

- 11 JSON op shapes with strict keys, three guard types and five block configs,
- placement on a 12-column grid with no overlaps,
- addressing only rune ids that exist in the snapshot.

Muse Glimmer 30B already reads and writes JSON well. Rank 16 is enough to teach the fast,
direct behaviour (one diff, no commentary) from about 350 training examples without
overfitting them, so it keeps the base model's ability to pick the right data in Data Discovery
requests it has not seen. It stays well inside the SMI limit of rank 64 and ships as a small,
portable `HF_PEFT_ADDON` that the same vLLM or SGLang server can load next to the base weights.

## Run it

```bash
cd framework
cp .env.example .env      # optional: add FIREWORKS_API_KEY or RUNES_MODEL_BASE_URL
npm install
npm run dev               # http://localhost:3000
npm test                  # 173 tests
```

Every visitor gets an isolated session with the Industrial Plant Ops preset. **Reset demo** in the
header returns to a fresh v1.

The verifier is also a CLI and the single source of truth for the benchmark and the training data:

```bash
echo '{"graph": {...}, "diff": {...}}' | npm run --silent verify:cli
echo '[{"graph": ...}, {"graph": ...}]' | npm run --silent verify:cli   # batch
```

## runes-bench

Deterministic scenarios scored by `verify-cli` plus intent assertions, run against the base model,
the fine-tuned Runes SLM and a frontier model. Scenarios and runner live in
[`model/bench`](model/bench).

| Model                  | verify pass rate       | intent pass rate | median latency |
| ---------------------- | ---------------------- | ---------------- | -------------- |
| Runes SLM (fine-tuned) | _pending training run_ | _pending_        | _pending_      |
| Base model             | _pending_              | _pending_        | _pending_      |
| Frontier               | _pending_              | _pending_        | _pending_      |

Numbers will be filled in from saved run artifacts only. No estimate will be reported as a
measurement.

## Material limitations

- **Live inference has not been exercised against a real model yet.** The router, the Muse Glimmer
  request options and every failure path are covered by tests with a mocked endpoint.
  All demo screenshots so far come from the offline presets.
- **The fine-tuned model is not trained yet.** The benchmark table above is empty on purpose.
- The graph contract is the boundary. Runes cannot add arbitrary React components, custom code or
  new block types at runtime; the model can only compose the predefined catalog.
- The rate limit for live compiles is in memory and per session (20 per 10 minutes, plus a global
  cap). Clearing cookies starts a new session; a multi-instance deployment needs a shared store.
- Telemetry and records are seeded demo data. There is no real OT connector in this build.
- SQLite is local to one server process, which fits a demo and a single edge box, not a cluster.

## AI assistance disclosure

This project was built during the Fireworks Ultra-fast Buildathon with heavy AI assistance, as the
rules require us to state:

- **Claude Code** (implementer) wrote most of the framework code and tests, routed through
  **Fireworks Nexus Auto**.
- **Codex** (reviewer, `qa`) ran code audits and test reviews, also through Fireworks Nexus Auto.
- **Antigravity** (architect) drafted the plan, the contracts and the model pipeline.

A human owner set the direction, made every product and model decision, tested the app and
approved each commit.

## License

Apache 2.0.
