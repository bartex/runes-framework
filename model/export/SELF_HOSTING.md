# Self-Hosting & Hugging Face Release (`@bartdarebel/runes-1-4b`)

Runes SLM is a **System-1 reflex compiler** — a lightweight LoRA fine-tune of **`Qwen/Qwen3-4B`** (Apache 2.0, `enable_thinking=False`, ~2.3 GB in 4-bit) — **6.75× smaller** than Grafana's 27B `o11y-1-flash`. It runs identically on **Fireworks Serverless LoRA** or **100% self-hosted** on a single laptop/edge GPU with zero DOM or telemetry leaving your network.

## 1. Run with Fireworks Serverless LoRA (Cloud)

```bash
export RUNES_MODEL_BASE_URL="https://api.fireworks.ai/inference/v1"
export FIREWORKS_API_KEY="fw_..."
export RUNES_SLM_MODEL="accounts/<account>/models/runes-1-4b-rlvr"
export RUNES_BASE_MODEL="accounts/fireworks/models/qwen3-4b"
```

## 2. Self-Host with vLLM (Single 8–16 GB GPU)

```bash
vllm serve Qwen/Qwen3-4B \
  --enable-lora \
  --lora-modules runes-1-4b=bartdarebel/runes-1-4b \
  --port 8000

export RUNES_MODEL_BASE_URL="http://localhost:8000/v1"
export RUNES_MODEL_API_KEY="local"
export RUNES_SLM_MODEL="runes-1-4b"
```

## 3. Self-Host Locally on Mac (MLX / Ollama — 100+ tok/s on M3/M4 Pro)

```bash
# Apple MLX server
mlx_lm.server --model Qwen/Qwen3-4B --adapter-path ./weights/runes-1-4b-mlx-lora --port 8080
export RUNES_MODEL_BASE_URL="http://localhost:8080/v1"
export RUNES_MODEL_API_KEY="local"
export RUNES_SLM_MODEL="Qwen/Qwen3-4B"

# Or Ollama (merged GGUF published at https://huggingface.co/bartdarebel/runes-1-4b)
ollama run hf.co/bartdarebel/runes-1-4b
```
