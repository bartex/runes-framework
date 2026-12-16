# Self-Hosting (Zero API Key) & Hugging Face Release (`@bartdarebel/runes-1-30b`)

Runes SLM is a LoRA fine-tune of **`meta-models/Muse-Glimmer-30B`** (**Apache 2.0**, 29B dense, System-1 `reasoning_effort: "low"`). It runs identically on **Fireworks SMI (Serverless LoRA, $0/h idle)** or **100% self-hosted on a single 24 GB GPU / workstation — with NO API key required**.

## 1. Cloud: Fireworks SMI (Serverless LoRA)

```bash
export FIREWORKS_API_KEY="fw_..."
export RUNES_SLM_MODEL="accounts/<account>/models/runes-1-30b-rlvr"
```

## 2. Self-Hosted with vLLM (Single 24 GB+ GPU — No API Key Needed)

```bash
vllm serve meta-models/Muse-Glimmer-30B \
  --enable-lora \
  --lora-modules runes-1-30b=bartdarebel/runes-1-30b \
  --port 8000

# In runes/framework/.env.local (NO API key required for self-hosted URLs!):
RUNES_MODEL_BASE_URL=http://localhost:8000/v1
RUNES_SLM_MODEL=runes-1-30b
```

## 3. Self-Hosted with Ollama / llama.cpp (~17 GB GGUF Q4_K_M + DFlash)

```bash
ollama run hf.co/bartdarebel/runes-1-30b

# In runes/framework/.env.local (NO API key required!):
RUNES_MODEL_BASE_URL=http://localhost:11434/v1
RUNES_SLM_MODEL=hf.co/bartdarebel/runes-1-30b
```
