# Runes

Change a running data-driven web app or dashboard by describing the change. No code edits, no
redeploy, no lost form state, one-click rollback.

An operator watches a turbine temperature spike past its limit and types _"add work orders linked
to alarms, require a root cause before closing"_. A moment later the module is live: a new entity,
a relation to the alarm, a backend guard that rejects closing without a root cause, a table, a
form and a navigation entry. The half-written form the operator had open is still there. One click
takes it all back.

## What is in this repo

| Path | What it is |
| --- | --- |
| `framework/` | Standalone TypeScript Application Graph runtime plus a Next.js 16 (App Router, React 19, Tailwind v4, better-sqlite3) reference shell. |
| `framework/docs/` | Guides, API reference, architecture and deployment notes. Start at [`framework/docs/index.mdx`](framework/docs/index.mdx). |
| `model/` | Runes-1 30B training pipeline (dataset builders, Hugging Face Jobs scripts, offline GRPO), `runes-bench` scenarios and saved results, and the Modal serving app. |

Runes-1 30B is a fine-tune of `meta-models/Muse-Glimmer-30B` (Apache 2.0, 29.9B dense). It was
trained with LoRA r=16 SFT, then out-of-distribution offline GRPO, and the adapter was merged back
into the base weights. The full BF16 checkpoint (13 safetensors shards, about 55.5 GB) is public on
Hugging Face: [bartdarebel/runes-1-30b](https://huggingface.co/bartdarebel/runes-1-30b).

Voice input is optional and off by default. When `RUNES_STT_BASE_URL` points at an
OpenAI-compatible `/v1/audio/transcriptions` endpoint running `Systran/faster-whisper-small.en`
(the Modal app in `model/serve/modal_vllm.py` serves it), the bar accepts spoken English. Press
⌘⇧M on macOS (Ctrl+Shift+M elsewhere), speak, and recording stops by itself after 1.5 seconds of
silence. Check the transcript, then run it like typed text.

## The idea

Runes keeps the whole application in a versioned **Application Graph**: entities, relations,
actions with backend guards, dashboard blocks on a 12-column canvas, theme, navigation and every
registered DOM surface. The Runes model never writes source code. It emits one **Atomic Graph
Diff**. A deterministic verifier decides whether that diff is safe. The runtime activates it as the
next graph version.

```
  Live DOM tree + 12-col canvas + live telemetry
                    │
                    ▼
              inspect(graph)             compact snapshot, ~600 tokens
                    │
                    ▼
     Runes-1 30B                          Muse-Glimmer-30B + LoRA r=16 SFT
     (one JSON Atomic Graph Diff)         + offline GRPO, merged BF16, FP8 vLLM
                    │
                    ▼
            runes.verify()                deterministic, in-process, no model in the loop
                    │   ✗ named check + message -> one repair retry, then the operator
                    ▼   ✓
     Atomic SQLite apply (vN -> vN+1)      one transaction, defaults backfilled
     + Form State Preservation             drafts live above the renderer
                    │
                    ▼
        1-click rollback to any vK        newer versions dropped, next diff is vK+1
```

## Why not the alternatives

|  | How it changes an app | What breaks |
| --- | --- | --- |
| Coding agents | Edit tens of files, rebuild, redeploy | Minutes per change, risky, interrupts users, loses form state |
| Generative UI (`vercel-labs/json-render`, A2UI) | Renders a one-off component from a prompt | Ephemeral: no persistent entities, no backend guards, no versions |
| Observability copilots (Grafana `o11y-1-flash`) | Edits queries and panels through tools | Read-only: cannot add data, relations, actions or guards |
| **Runes** | One verified atomic diff to a persistent graph | Scope is bounded by the graph contract, by design |

## What the model can change

11 atomic operations, applied in order inside one transaction:

| Area | Operations |
| --- | --- |
| Data model | `add_entity`, `add_field`, `add_relation` |
| Behaviour | `add_action`, `add_guard` (`require_non_empty`, `forbid_when`, `numeric_compare`) |
| Canvas | `add_dashboard_block`, `update_dashboard_block`, `remove_dashboard_block` |
| Shell | `update_theme`, `update_navigation`, `update_surface` |

`verify()` returns a pass or fail for 11 named checks: schema, unique ids, referential integrity,
field types, guard fields, theme (WCAG AA contrast), navigation, surfaces (no hallucinated DOM
ids), layout (12-column fit, no overlap on the final state), no data loss and reversibility.
Details are in [`framework/docs/ARCHITECTURE.md`](framework/docs/ARCHITECTURE.md).

## Component catalog and Next.js integration

Every visible part of the app is a registered surface the graph can address. The renderer is a
small set of predefined components that read the graph; nothing is generated as code.

```tsx
<RunesProvider value={runtime}>
  <Header /> {/* shell_header */}
  <SideNav /> {/* shell_sidebar, nav_<id> */}
  <DashboardCanvas> {/* 12-column grid from graph.dashboardBlocks */}
    <RuneSurface runeId="block_temperature_trend" kind="block">
      <TimeseriesBlock block={block} />
    </RuneSurface>
  </DashboardCanvas>
  <RunesBar /> {/* inspect -> compile -> verify -> activate */}
</RunesProvider>
```

| Component | Graph source | What it renders |
| --- | --- | --- |
| `TimeseriesBlock` | `metricKey`, `config.threshold`, `config.unit` | SVG trend, limit line, breach points, tooltip |
| `KpiBlock` | `aggregate` over records or telemetry | Big number with caption |
| `AlarmTableBlock` | alarm entity + transition actions | Severity, value vs limit, inline actions |
| `EntityTableBlock` | any entity + relations + actions | Records, references by name, action modal with guard errors |
| `ActionFormBlock` | one action | Typed form; drafts survive graph changes |

`<RuneSurface>` writes `data-rune-id` and `data-rune-kind` into the DOM and applies
`graph.surfaces[runeId]` live (label, accent, background, hidden, emphasis). Inspect mode pins any
surface into the prompt context. Before each run the live DOM tree, with real screen geometry, is
sent to the model next to the graph snapshot.

## The Runes bar

All Runes controls live in one floating bar, so the host app's header and sidebar stay untouched.

- It shrinks to the Runes logo after 2 seconds of idle and comes back on a click, ⌘K (Ctrl+K)
  or ⌘⇧M. Enter or ⌘Enter runs the prompt.
- The crosshair button turns on Inspect. Click any block, table, nav item or action to pin it to
  the prompt; the chip has an × to unpin, and the pin clears after a successful activation.
- Ideas are built from the live app state for the page you are on. On the Overview they suggest
  charts for unplotted metrics, missing modules or a theme switch. On an entity page they suggest
  a field, a guard, a KPI or a nav change for that entity. The last 10 prompts you ran are skipped.
- The result drawer shows your prompt, the model's summary, the verify checks and the operations.
  Failed checks open the operation list by themselves. After activation the drawer hides itself
  (Off, 3, 5 or 10 seconds; hovering keeps it open).
- If a live diff fails `verify()`, the compile service sends the failed check codes and messages
  back to the model once and verifies the new answer. That is at most two model calls; if the
  repair also fails, you see the real verify failure.
- More holds the connection card (mode, model, endpoint, voice STT, last reply, Test connection),
  auto-activate, auto-hide, voice input, version history and Reset demo data.
- Rolling back to an earlier version restores that exact version and drops the newer ones, so
  there are no extra version numbers. If the rollback would delete records of entities the older
  version does not have, the history sheet asks first.

## Measured benchmark

`runes-bench` is 28 held-out scenarios across 4 domains that are not in the training data
(`industrial_plant`, `gpu_cluster`, `autonomous_fleet`, `saas_ops`), spread over tiers T1 to T6.
Every run was scored by the same TypeScript `verify-cli` and declarative intent checks. The table
is copied from the four saved run files; nothing here is estimated.

| Run | JSON valid | Verify pass | Intent pass | Avg completion tokens | p50 | p95 | Output tok/s | Saved results |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Base `Muse-Glimmer-30B` (BF16, HF Jobs) | 100% | 96.43% | 82.14% | 676.4 | 36.9 s | 65.5 s | 18.3 | [hf_base](model/bench/results/20261216T162301Z_hf_base.json) |
| Runes-1 SFT LoRA r=16 (BF16, HF Jobs) | 100% | 96.43% | 89.29% | 170.7 | 7.8 s | 24.7 s | 15.9 | [hf_sft](model/bench/results/20261217T152412Z_hf_sft.json) |
| Runes-1 SFT + offline GRPO (BF16, HF Jobs) | 100% | 96.43% | 89.29% | 171.0 | 7.4 s | 24.3 s | 17.2 | [hf_grpo](model/bench/results/20261218T120941Z_hf_grpo.json) |
| Runes-1 merged BF16 served FP8 (Modal H200, vLLM 0.35.0) | 100% | 96.43% | 89.29% | 169.2 | 1.85 s | 5.01 s | 70.7 | [modal_vllm_fp8](model/bench/results/20261220T153426Z_modal_vllm_fp8.json) |

Verify passes 27 of 28 scenarios in all four runs. Compared with the base model, the merged model
served FP8 on Modal cuts average completion length from 676.4 to 169.2 tokens, p50 latency from
36.9 s to 1.85 s and p95 latency from 65.5 s to 5.01 s, and raises intent pass from 82.14% to
89.29%.

### How Runes-1 was trained

The SFT dataset has 3,456 rows (3,179 train, 277 validation) across 16 domains. Every row passed
the real TypeScript `verify()` with 0 rejections. Training used LoRA rank 16, alpha 32, dropout
0.05 on 7 linear modules (112,164,864 trainable parameters, 0.3753% of the model), 1 epoch over
199 steps, max length 4096, on one H200 via Hugging Face Jobs (3,968.8 s, 82.83 GB peak GPU
memory).

For the RL step, 200 hard out-of-distribution prompts across 8 new domains carry 683 intent
checks. 800 rollouts were scored locally with `verify()` plus intent checks, 22 groups had reward
variance (88 contrastive rollouts), and offline GRPO ran 12 steps in 331.5 s. The reward is
`json_valid` 0.10, `pure_json` 0.05, `verify_ok` 0.45, intent check ratio 0.35 and `parsimony`
0.05. The adapter was then merged into the base weights. Full details are in
[`model/MODEL_CARD.md`](model/MODEL_CARD.md); raw outputs are in
[`model/bench/results/`](model/bench/results).

## Quick start

### 1. Run the framework locally

```bash
cd framework
npm install
npm run dev               # http://localhost:3000
npm test                  # 303 tests in 23 files
```

With no key set, the app starts in offline demo mode and the demo presets still run (the MOC
preset appears once Work Orders exist). Every visitor gets an isolated session on the Industrial
Plant Ops seed at v1. **Reset demo data** in the bar's More menu returns to a fresh v1.

The framework picks one of three hosting modes from the environment:

| Mode | How it is picked | Model calls |
| --- | --- | --- |
| Hosted Fireworks endpoint | Default base URL plus `FIREWORKS_API_KEY` | Live |
| Self-hosted | `RUNES_MODEL_BASE_URL` points anywhere else | Live, no API key needed |
| Offline demo | Default base URL, no key | None, the demo presets still run |

### 2. Serve Runes-1 30B with vLLM (FP8)

One H200 or H100:

```bash
vllm serve bartdarebel/runes-1-30b \
  --served-model-name runes-1-30b \
  --quantization fp8 \
  --language-model-only \
  --enable-prefix-caching \
  --enable-chunked-prefill \
  --max-model-len 8192 \
  --gpu-memory-utilization 0.90 \
  --port 8000
```

Then set two variables in `framework/.env`:

```bash
RUNES_MODEL_BASE_URL=http://localhost:8000/v1
RUNES_SLM_MODEL=runes-1-30b
```

No API key is required. The router posts to `<RUNES_MODEL_BASE_URL>/chat/completions`, so the base
URL should end at `/v1`. The connection label reads **Self-hosted SLM**.

### 3. Or use a hosted Fireworks endpoint

Leave `RUNES_MODEL_BASE_URL` at its default `https://api.fireworks.ai/inference/v1`, set
`FIREWORKS_API_KEY`, and set `RUNES_SLM_MODEL` to a model id on your Fireworks account (the
default is `accounts/fireworks/models/muse-glimmer-30b`).

The router enforces the key rule: `FIREWORKS_API_KEY` is only sent when the base URL is `https`
and the host is `fireworks.ai` or a subdomain of it. Any other base URL, including the Fireworks
host over plain `http`, is treated as self-hosted and receives `RUNES_MODEL_API_KEY` only, if set.
Every variable and default is listed in [`framework/.env.example`](framework/.env.example).
More rules for contributors and coding agents are in [`AGENTS.md`](AGENTS.md).

### 4. Optional voice input

```bash
RUNES_STT_BASE_URL=https://<your-stt-endpoint>
```

The endpoint must speak the OpenAI-compatible `/v1/audio/transcriptions` API and serve
`Systran/faster-whisper-small.en`; the client appends `/v1/audio/transcriptions` to the base
address, so leave `/v1` off. The Modal app in
[`model/serve/modal_vllm.py`](model/serve/modal_vllm.py) runs it next to the vLLM server. If set,
`RUNES_MODEL_API_KEY` is sent as the bearer token; `FIREWORKS_API_KEY` never is. Voice is English
only, accepts audio up to 10 MB, and times out after 25 seconds. Leave the variable empty to
disable voice input; the bar shows **Not configured**.

### 5. Load your own data

The runtime is standalone. The engine and services read and write through one interface,
`RunesDataSource`, with five synchronous methods: `listRecords`, `getRecord`, `upsertRecord`,
`listTelemetry` and `listMetricKeys`. Two implementations ship: `MemoryDataSource` for tests and
`SqliteDataSource` for the server. The server creates a `SqliteDataSource` for the session inside
each runtime, compile and ingest call.

In the reference shell, `POST /api/ingest` writes records and telemetry for the session cookie.
Limits are 200 records, 2000 telemetry points and 256 KB per call; a duplicate record id inside
one batch returns `422 duplicate_record_id`.

```bash
curl -s http://localhost:3000/api/session -c cookies.txt > /dev/null
curl -s -X POST http://localhost:3000/api/ingest \
  -H 'content-type: application/json' -b cookies.txt \
  -d '{
    "records": [{ "id": "asset-t9", "entityId": "asset", "data": { "name": "Cooling pump P9", "kind": "compressor", "status": "degraded" } }],
    "telemetry": [{ "assetId": "asset-t9", "metricKey": "vibration", "ts": "2026-12-16T12:00:00.000Z", "value": 7.2 }]
  }' | jq -c .
```

Reload the page to see the new row.

### 6. Verify a diff from the CLI

The verifier is also a CLI and the single source of truth for the benchmark and the training data:

```bash
echo '{"graph": {...}, "diff": {...}}' | npm run --silent verify:cli
echo '[{"graph": ...}, {"graph": ...}]' | npm run --silent verify:cli   # batch
```

### 7. Run the Python side

```bash
cd model
uv run pytest -q          # 71 tests, including TypeScript and Python prompt parity
```

## Material limitations

- The model emits the Runes Atomic Graph Diff DSL: 11 operations, 5 block types, 3 guard types. It
  cannot add arbitrary React or HTML, custom code or per-card CSS overrides. That is a deliberate
  trade-off. Because the output is constrained, deterministic verification runs in well under
  1 ms (measured locally) and catches schema errors, unknown ids, 12-column overlap, WCAG AA
  contrast failures and data loss before anything is written.
- Training data is synthetic: 3,456 SFT rows across 16 domains and 200 out-of-distribution RLVR
  prompts across 8 domains. It is not production application traffic, and prompts are
  English-focused.
- On the 28 held-out scenarios there is one real failure, `saas_t6_discover_rps_and_degraded_kpi`.
  The model emitted a KPI with `metricKey: "service"`, an unknown metric in that graph, and
  `verify()` rejected it with `referential_integrity/block_metric_unknown`. Two T1 scenarios
  (`flt_t1_payload_kpi` and `saas_t1_rps_chart`) pass `verify()` but miss strict block-id checks:
  the model named a block `alerts_table` instead of `flight_alerts`, and `throughput_chart`
  instead of `rps_chart`.
- Raw vLLM output starts with a `to=user` channel prefix. The HF Jobs evals stripped it with
  `clean_output` before scoring (`pure_json` 28/28). The Modal run scored raw output (`pure_json`
  0/28), which lowered the reward's cleanliness bonus from 0.05 to 0.02 and mean reward from
  0.9661 to 0.9371. Balanced-brace JSON extraction parses all 28 outputs either way, and the
  framework router uses the same extraction (first `{` to its matching `}`).
- Operational limits: live compiles are rate limited in memory per process (20 per 10 minutes per
  session, 2 concurrent, 300 global), sessions are anonymous cookies with no auth or RBAC, SQLite
  is local to one server process, and the seed data is synthetic telemetry with no real OT
  connector. More in [`framework/docs/limits.mdx`](framework/docs/limits.mdx) and
  [`framework/docs/deploying.mdx`](framework/docs/deploying.mdx).

## Next steps

- Guards are single-condition today, so "block critical work orders without an assignee" can only
  be approximated. A conditional guard type and a `remove_guard` operation are next.
- Layout requests that move several blocks often overlap others; the model moves the requested
  blocks but does not reflow the rest. `verify()` catches every case, and the repair retry fixes
  some. Training on more layout edits should close the gap.
- Muse Glimmer 1.5 came out on December 18
  ([dev.meta.ai/models/muse-glimmer](https://dev.meta.ai/models/muse-glimmer)). Retraining
  Runes-1 on it with the same dataset and `runes-bench` is the obvious next experiment.

## Buildathon and AI assistance disclosure

Runes was built clean-room for the Fireworks AI | HackerSquad Ultra-fast Buildathon, December 14
to 20, 2026. As the rules require, here is the material AI assistance and the infrastructure used:

- Coding and QA were assisted by Claude Code and Codex, routed through Fireworks Nexus Auto, and
  orchestrated with Antigravity.
- Model training ran on Hugging Face Jobs. Live FP8 inference and voice transcription run on
  Modal.
- The human owner set the direction, made every product and model decision, tested the app, and
  approved each commit.

## License

Apache 2.0. The base model `meta-models/Muse-Glimmer-30B` is Apache 2.0, and third-party
dependencies (Next.js, React, vLLM, faster-whisper and others) keep their own open-source
licenses.
