# Self-Hosting & Hugging Face Release (`@bartdarebel/runes-1-8b`)

Runes SLM is a lightweight LoRA fine-tune of **`Qwen/Qwen3-8B`** (Apache 2.0) — **3.4x smaller** than Grafana's 27B `o11y-1-flash` — and runs identically on **Fireworks Serverless LoRA** or **100% self-hosted** on a single GPU or Apple Silicon Mac with zero telemetry leaving your network.

## 1. Run with Fireworks Serverless LoRA (Live Demo)

```bash
export RUNES_MODEL_BASE_URL="https://api.fireworks.ai/inference/v1"
export FIREWORKS_API_KEY="fw_..."
export RUNES_SLM_MODEL="accounts/<account>/models/runes-1-8b-rlvr"
export RUNES_BASE_MODEL="accounts/fireworks/models/qwen3-8b"
```

## 2. Self-Host with vLLM (Single 16–24 GB GPU)

```bash
vllm serve Qwen/Qwen3-8B \
  --enable-lora \
  --lora-modules runes-1-8b=bartdarebel/runes-1-8b \
  --port 8000

export RUNES_MODEL_BASE_URL="http://localhost:8000/v1"
export RUNES_MODEL_API_KEY="local"
export RUNES_SLM_MODEL="runes-1-8b"
```

## 3. Self-Host Locally on Mac (Ollama / MLX)

```bash
# Using merged GGUF / MLX weights published at https://huggingface.co/bartdarebel/runes-1-8b
ollama run hf.co/bartdarebel/runes-1-8b
export RUNES_MODEL_BASE_URL="http://localhost:11434/v1"
export RUNES_MODEL_API_KEY="ollama"
export RUNES_SLM_MODEL="hf.co/bartdarebel/runes-1-8b"
```
