<p align="center">
  <img src="framework/docs/logo.svg" width="120" alt="Runes" />
</p>

<h1 align="center">Runes</h1>

<p align="center">Turn live data into verified UI, forms, and backend rules in seconds using a TypeScript runtime and an open-weight model.</p>

<p align="center">
  <a href="framework/docs/index.mdx">Documentation</a> ·
  <a href="framework/docs/getting-started.mdx">Quickstart</a> ·
  <a href="https://huggingface.co/bartdarebel/runes-1-30b">Runes-1 Model</a> ·
  <a href="framework/docs/ARCHITECTURE.md">Architecture</a> ·
  <a href="framework/docs/limits.mdx">Limits</a>
</p>

<p align="center">
  <img src="framework/docs/diagrams/how-it-works.svg" width="740" alt="How Runes works: one sentence to a verified live change" />
</p>

Describe a change in one sentence. Runes keeps the whole app in a versioned JSON graph, the
Runes-1 model returns one small diff, `verify()` checks it in-process, and the runtime applies it
live as the next version. Open forms keep their drafts, and one click rolls back.

## Getting Started

```bash
git clone https://github.com/bartex/runes-framework.git
cd runes-framework/framework
npm install
npm run dev   # http://localhost:3000
```

With no API key set, the app starts in Offline mode and the demo presets still run. To connect a
model, serve Runes-1 with vLLM FP8 or set `FIREWORKS_API_KEY`. Full steps are in the
[Quickstart](framework/docs/getting-started.mdx).

## Documentation

- [Docs home](framework/docs/index.mdx): Runes in 30 seconds and all starting paths.
- [Quickstart](framework/docs/getting-started.mdx): run locally, swap the seed, load data.
- [Connect your data](framework/docs/core-concepts/data-sources.mdx): `RunesDataSource`,
  `POST /api/ingest` and live metrics.
- [Verify](framework/docs/core-concepts/verify.mdx): the 11 deterministic checks and error codes.
- [Hosting](framework/docs/hosting.mdx): vLLM FP8, Fireworks, SGLang and voice STT.
- [Deploying](framework/docs/deploying.mdx): production build, database, security model.
- [Architecture](framework/docs/ARCHITECTURE.md): the full runtime contract.

## Runes-1 Model & Benchmarks

Runes-1 is a fine-tune of `meta-models/Muse-Glimmer-30B` (Apache 2.0). It was trained with LoRA
r=16 SFT, then out-of-distribution offline GRPO, and merged back into BF16 weights. The full
checkpoint is public on Hugging Face:
[bartdarebel/runes-1-30b](https://huggingface.co/bartdarebel/runes-1-30b). Training details are in
[`model/MODEL_CARD.md`](model/MODEL_CARD.md).

`runes-bench` is 28 held-out scenarios across 4 domains that are not in the training data. Every
run was scored by the same TypeScript `verify-cli` and declarative intent checks. The table is
copied from the four saved run files; nothing is estimated.

| Run | JSON valid | Verify pass | Intent pass | Avg tokens | p50 | p95 | Output tok/s | Saved results |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Base `Muse-Glimmer-30B` (BF16, HF Jobs) | 100% | 96.43% | 82.14% | 676.4 | 36.9 s | 65.5 s | 18.3 | [hf_base](model/bench/results/20261216T162301Z_hf_base.json) |
| Runes-1 SFT LoRA r=16 (BF16, HF Jobs) | 100% | 96.43% | 89.29% | 170.7 | 7.8 s | 24.7 s | 15.9 | [hf_sft](model/bench/results/20261217T152412Z_hf_sft.json) |
| Runes-1 SFT + offline GRPO (BF16, HF Jobs) | 100% | 96.43% | 89.29% | 171.0 | 7.4 s | 24.3 s | 17.2 | [hf_grpo](model/bench/results/20261218T120941Z_hf_grpo.json) |
| Runes-1 merged BF16, served FP8 (Modal H200, vLLM 0.35.0) | 100% | 96.43% | 89.29% | 169.2 | 1.85 s | 5.01 s | 70.7 | [modal_vllm_fp8](model/bench/results/20261220T153426Z_modal_vllm_fp8.json) |

Verify passes 27 of 28 scenarios in all four runs. Served FP8 on Modal, Runes-1 cuts p50 latency
from 36.9 s to 1.85 s and raises intent pass from 82.14% to 89.29%.

## Repository Layout

| Path | What it is |
| --- | --- |
| `framework/` | TypeScript Application Graph runtime plus the Next.js 16 reference shell |
| `framework/docs/` | Guides, API reference, architecture, diagrams and deployment notes |
| `model/` | Runes-1 dataset builders, training jobs, `runes-bench` scenarios and results, Modal serving app |
| `AGENTS.md` | Contributor notes, enforced boundaries and shared helpers |

## Testing

```bash
cd framework && npm test   # 303/303 tests
cd model && uv run pytest  # 71/71 tests, includes TypeScript and Python prompt parity
```

## Limits

- **Constrained DSL, not arbitrary code.** Runes composes 11 op types, 5 block types and 3 guard
  types. It cannot add arbitrary CSS or JSX. Because the output is bounded, `verify()` runs in
  well under 1 ms (measured locally) and catches schema errors, unknown ids, 12-column overlap,
  WCAG AA contrast failures and data loss before anything is written.
- **Synthetic training data.** 3,456 SFT rows across 16 domains and 200 out-of-distribution RLVR
  prompts across 8 domains. Not production traffic, English-focused.
- **Known benchmark misses.** One real failure on the 28 scenarios, `saas_t6_discover_rps_and_degraded_kpi`
  (a KPI with `metricKey: "service"`, rejected with `block_metric_unknown`). Two T1 scenarios
  (`flt_t1_payload_kpi`, `saas_t1_rps_chart`) pass `verify()` but miss strict block-id checks.
- **Single-condition guards.** "Block critical work orders without an assignee" can only be
  approximated today. A conditional guard type and `remove_guard` are next. Multi-block layout
  moves do not reflow the remaining blocks yet; `verify()` catches overlaps.
- **Roadmap.** Muse Glimmer 1.5 shipped on December 18
  ([dev.meta.ai/models/muse-glimmer](https://dev.meta.ai/models/muse-glimmer)). Retraining Runes-1
  on it with the same dataset and `runes-bench` is the obvious next experiment. More in
  [Limits](framework/docs/limits.mdx).

## Buildathon & AI Assistance Disclosure

Runes was built clean-room for the Fireworks AI | HackerSquad Ultra-fast Buildathon, December 14
to 20, 2026.

- Coding and QA were assisted by Claude Code and Codex, routed through Fireworks Nexus Auto, and
  orchestrated with Antigravity.
- Model training ran on Hugging Face Jobs. Live FP8 inference and voice transcription
  (`Systran/faster-whisper-small.en`) run on Modal.
- The human owner set the direction, made every product and model decision, tested the app, and
  approved each commit.

## License

Apache 2.0. The base model `meta-models/Muse-Glimmer-30B` is Apache 2.0, and third-party
dependencies (Next.js, React, vLLM, faster-whisper and others) keep their own MIT or Apache 2.0
open-source licenses.
