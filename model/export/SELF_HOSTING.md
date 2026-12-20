# Deployment & Hugging Face Release (`@bartdarebel/runes-1-30b`)

Runes SLM is a fine-tune of **`meta-models/Muse-Glimmer-30B`** (**Apache 2.0**, 29B dense, called with `reasoning_effort: "low"`). The final GRPO LoRA adapter (rank 16, `alpha=32`) is published at **`bartdarebel/runes-1-30b-lora`**, and the merged BF16 model is published at **`bartdarebel/runes-1-30b`**. Primary hosting is **Fireworks SMI (Serverless LoRA, $0/h idle)**, and teams requiring private or fast dedicated hosting can run the same merged model on **vLLM** (local GPU or Modal H200 FP8) with zero API key required.

## 1. Primary: Fireworks SMI (Serverless LoRA)

```bash
export FIREWORKS_API_KEY="fw_..."
export RUNES_SLM_MODEL="accounts/<account>/models/runes-1-30b-rlvr"
```

## 2. Modal `1x H200` + vLLM FP8 (Blazing Fast, $0/h Idle)

The Modal app `runes-1-vllm` serves the merged BF16 model `bartdarebel/runes-1-30b` with `vllm/vllm-openai:v0.35.0` (vLLM 0.35.0 supports `MuseGlimmerForConditionalGeneration`), online FP8 quantization on one H200, prefix caching, chunked prefill, and `--language-model-only` (text decoder only, vision tower skipped).

- `min_containers=0`, `max_containers=2`, `scaledown_window=600` (10 minutes warm, then $0/h idle).
- Persistent volumes: `runes-hf-cache` (`/root/.cache/huggingface`) and `runes-vllm-cache` (`/root/.cache/vllm`), so the 55.5 GB checkpoint downloads once and later cold starts reuse the cache.
- Private checkpoint access via Modal Secret `runes-hf-secret` (`HF_TOKEN`).

Deploy (creates `runes-hf-secret` from `~/.cache/huggingface/token` if missing, then deploys):

```bash
cd /Users/bart/code/cai/fireworksai
./scripts/serve_modal_deploy.sh
```

Optional cache prefetch on CPU before the first GPU request (no GPU cost):

```bash
export PATH="/Users/bart/.local/bin:$PATH"
modal run /Users/bart/code/cai/fireworksai/runes/model/serve/modal_vllm.py::download_weights
```

Test the endpoint (1 warmup + 2 measured latency/tok/s calls on a real Runes prompt):

```bash
./scripts/serve_modal_test.sh https://<workspace>--runes-1-vllm-serve.modal.run
```

Full 28-scenario benchmark:

```bash
./scripts/serve_modal_test.sh https://<workspace>--runes-1-vllm-serve.modal.run --bench
```

Local `vllm serve` flags used inside the Modal container:

```bash
vllm serve bartdarebel/runes-1-30b \
  --served-model-name runes-1-30b \
  --host 0.0.0.0 \
  --port 8000 \
  --quantization fp8 \
  --language-model-only \
  --enable-prefix-caching \
  --enable-chunked-prefill \
  --max-model-len 8192 \
  --gpu-memory-utilization 0.90
```

Client configuration (no API key required for self-hosted URLs):

```bash
RUNES_MODEL_BASE_URL=https://<workspace>--runes-1-vllm-serve.modal.run/v1
RUNES_SLM_MODEL=runes-1-30b
```

## 3. On-Premise / Self-Hosted with vLLM (Single GPU, Merged BF16)

```bash
vllm serve bartdarebel/runes-1-30b \
  --served-model-name runes-1-30b \
  --language-model-only \
  --max-model-len 8192 \
  --port 8000

# In runes/framework/.env.local (NO API key required for self-hosted URLs):
RUNES_MODEL_BASE_URL=http://localhost:8000/v1
RUNES_SLM_MODEL=runes-1-30b
```

To serve the adapter instead of the merged model, use `bartdarebel/runes-1-30b-lora`:

```bash
vllm serve meta-models/Muse-Glimmer-30B \
  --enable-lora \
  --lora-modules runes-1-30b=bartdarebel/runes-1-30b-lora \
  --port 8000
```
