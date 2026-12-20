---
base_model: meta-models/Muse-Glimmer-30B
base_model_relation: finetune
license: apache-2.0
language:
  - en
pipeline_tag: text-generation
library_name: transformers
tags:
  - runes
  - structured-output
  - json-diff
  - grpo
  - sft
  - vllm
---

# Runes-1 30B

Runes-1 30B is a fine-tune of `meta-models/Muse-Glimmer-30B` (Apache 2.0, 29.9B dense). It takes a natural-language UI/app request plus a compact Application Graph snapshot (roughly 600 tokens of JSON) and returns a verified Atomic Graph Diff JSON for the Runes runtime.

The output is a small object with a `summary` string and an `ops` list. The TypeScript verifier (`runes.verify()` and apply) checks schema, referential integrity, layout overlap, guard fields, theme contrast, and no-data-loss rules before the diff is accepted.

The final GRPO LoRA adapter was merged back into the base model, so this repo contains standalone BF16 weights (13 safetensors shards, about 55.5 GB). You can serve it directly in vLLM or SGLang without loading a separate adapter.

## What was built and run

1. Synthetic verified SFT dataset. 3,456 unique examples split into 3,179 train and 277 validation rows across 16 domains: `energy_grid`, `biotech_lab`, `cold_chain`, `fin_payments`, `robotics_cell`, `maritime_port`, `datacenter_cooling`, `water_treatment`, `rail_telemetry`, `solar_farm`, `semiconductor_fab`, `warehouse_agv`, `hospital_icu`, `telecom_ran`, `mining_haulage`, and `aviation_mro`. The rows cover 6 tiers (T1 through T6, including T6 live metric discovery), 3 canvas topologies (sparse, medium, asymmetric), and 4 light plus 4 dark WCAG AA palettes. Every row passed the real TypeScript `runes.verify()` engine with 0 rejected rows. 94.44% of rows carry runtime-exact `metrics_live:` data; 5.56% carry `metrics_live: no telemetry`.

2. Base model evaluation. `meta-models/Muse-Glimmer-30B` was scored on 28 held-out `runes-bench` scenarios across 4 unseen domains: `industrial_plant`, `gpu_cluster`, `autonomous_fleet`, and `saas_ops`. The scenarios span T1 to T6, with 4 to 7 scenarios per tier.

3. SFT training. LoRA rank 16, alpha 32, dropout 0.05, applied to 7 linear modules (`q_proj`, `k_proj`, `v_proj`, `o_proj`, `gate_proj`, `up_proj`, `down_proj`). Trainable parameters: 112,164,864 (0.3753% of the model). Training ran for 1 epoch / 199 steps with effective batch 16 (micro-batch 2, gradient accumulation 8), learning rate 6e-5 with cosine decay and 9 warmup steps, max length 4096. It ran on an NVIDIA H200 via Hugging Face Jobs for 3,968.8 s (66 minutes) with 82.83 GB peak GPU memory and final validation loss 0.0.

4. Out-of-distribution RLVR / Offline GRPO. 200 hard OOD prompts across 8 new domains: `crm_sales`, `erp_inventory`, `smart_building`, `ev_charging`, `oil_pipeline`, `wind_offshore`, `pharma_coldroom`, and `air_cargo`. The prompts are split across 6 categories (34, 33, 34, 33, 33, 33) and carry 683 declarative intent checks. 800 rollouts were generated (group size 4, temperature 0.7, top-p 0.95, max new tokens 1024) and scored locally with deterministic TypeScript `verify()` plus intent checks. The reward combines `json_valid` 0.10, `pure_json` 0.05, `verify_ok` 0.45, intent check ratio 0.35, and `parsimony` 0.05. 22 groups had reward variance, leaving 88 contrastive rollouts. Offline GRPO trained for 12 steps (2 epochs, 6 steps per epoch) with lr 4e-6, `beta_kl` 0.04, clip epsilon 0.2, effective batch 16, micro-batch 2, max length 4096, in 331.5 s with 77.83 GB peak GPU memory.

5. Full BF16 merge and FP8 serving. The GRPO adapter was merged into the base model to produce the 13-shard BF16 checkpoint in this repo. A live run served it on Modal with one H200 using vLLM 0.35.0: `--quantization fp8`, `--language-model-only`, `--enable-prefix-caching`, and `--enable-chunked-prefill`.

## Benchmark results

All four runs used the same 28 held-out `runes-bench` scenarios.

| Run | JSON valid | Verify pass | Intent pass | Avg completion tokens | p50 latency | p95 latency | Output tok/s |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Base `Muse-Glimmer-30B` (BF16, HF Jobs) | 100% | 96.43% | 82.14% | 676.4 | 36.9 s | 65.5 s | 18.3 |
| Runes-1 SFT LoRA r=16 (BF16, HF Jobs) | 100% | 96.43% | 89.29% | 170.7 | 7.8 s | 24.7 s | 15.9 |
| Runes-1 SFT + Offline GRPO (BF16, HF Jobs) | 100% | 96.43% | 89.29% | 171.0 | 7.4 s | 24.3 s | 17.2 |
| Runes-1 merged BF16 served FP8 (Modal H200, vLLM 0.35.0) | 100% | 96.43% | 89.29% | 169.2 | 1.85 s | 5.01 s | 70.7 |

Per-tier results for the live Modal FP8 run:

| Tier | Scenarios | Verify pass | Intent pass | Mean reward |
| --- | --- | --- | --- | --- |
| T1 | 5 | 100% | 60% | 0.93 |
| T2 | 4 | 100% | 100% | 0.97 |
| T3 | 4 | 100% | 100% | 0.97 |
| T4 | 7 | 100% | 100% | 0.97 |
| T5 | 4 | 100% | 100% | 0.97 |
| T6 | 4 | 75% | 75% | 0.79 |

Two T1 intent misses are strict block-ID mismatches, not layout errors. In `flt_t1_payload_kpi`, the model placed the payload KPI and an alarm table side by side at y=8 and verify passed, but it named the second block `alerts_table` instead of the expected `flight_alerts`. In `saas_t1_rps_chart`, the model placed a throughput timeseries and an open-incidents KPI side by side at y=8 and verify passed, but it named the chart `throughput_chart` instead of `rps_chart`.

The one real T6 failure is `saas_t6_discover_rps_and_degraded_kpi`. The model emitted a KPI block with `metricKey: "service"`, which is not a known metric in that graph. `runes.verify()` rejected it with `referential_integrity/block_metric_unknown`.

Mean reward for the Modal FP8 run is 0.9371 versus 0.9661 for the HF Jobs GRPO run, even though verify and intent pass rates are the same. The HF Jobs evals stripped the `to=user` header via `clean_output` before scoring, so `pure_json` was 28/28. The Modal run scored raw vLLM output that still carried the `to=user` prefix, which dropped the cleanliness bonus from 0.05 to 0.02, while balanced-brace JSON extraction still parsed 28/28.

## Quick start

Serve the merged model with vLLM on one H200 or H100 using FP8:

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

Call the OpenAI-compatible API:

```bash
curl http://localhost:8000/v1/chat/completions \
  -H "Content-Type: application/json" \
  -d '{
    "model": "runes-1-30b",
    "temperature": 0,
    "max_tokens": 2048,
    "messages": [
      {"role": "system", "content": "<Runes system prompt>"},
      {"role": "user", "content": "<Application Graph JSON + request + metrics_live>"}
    ]
  }'
```

The response contains the Atomic Graph Diff JSON in `choices[0].message.content`. Run the TypeScript verifier before applying it. The raw model can prepend a `to=user` channel prefix, so use balanced-brace JSON extraction rather than assuming the first character is `{`.

## Limitations and scope

- Training data is synthetic. It covers 16 SFT domains and 8 OOD RLVR domains, but it is not production application traffic.
- The model emits the Runes Atomic Graph Diff DSL, not arbitrary free-form React or HTML code. It is scoped to the Runes Application Graph schema and its operations.
- Prompts and training data are English-focused.
- Raw vLLM output can include a `to=user` prefix. The HF Jobs evals stripped it with `clean_output` before scoring (`pure_json` 28/28), but raw-output evaluation on Modal kept it, lowering the cleanliness bonus from 0.05 to 0.02 while balanced-brace JSON extraction still parsed 28/28.
- One T6 scenario (`saas_t6`) still fails verify with an unknown metric key. Two T1 scenarios miss strict block-ID checks while passing verify.
- SFT validation loss reached 0.0, so validation loss is not a useful signal for generalization here. The held-out `runes-bench` scores are the meaningful check.

## Credits and build context

Built clean-room for the Fireworks AI | HackerSquad Ultra-fast Buildathon, Dec 14 to 20, 2026. Coding workflow was assisted by Claude Code and Codex routed via Fireworks Nexus Auto. Training ran on Hugging Face Jobs. Base model: `meta-models/Muse-Glimmer-30B` (Apache 2.0).
