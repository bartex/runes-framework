# Deployment & Hugging Face Release (`@bartdarebel/runes-1-30b`)

Runes SLM is a **LoRA (rank 16)** fine-tune of **`meta-models/Muse-Glimmer-30B`** (**Apache 2.0**, 29B dense, called with `reasoning_effort: "low"`). Primary hosting is **Fireworks SMI (Serverless LoRA, $0/h idle)**, and teams requiring private on-premise hosting can run the same PEFT adapter on **vLLM** with zero API key required.

## 1. Primary: Fireworks SMI (Serverless LoRA)

```bash
export FIREWORKS_API_KEY="fw_..."
export RUNES_SLM_MODEL="accounts/<account>/models/runes-1-30b-rlvr"
```

## 2. On-Premise / Self-Hosted with vLLM (Single GPU — No API Key Needed)

```bash
vllm serve meta-models/Muse-Glimmer-30B \
  --enable-lora \
  --lora-modules runes-1-30b=bartdarebel/runes-1-30b \
  --port 8000

# In runes/framework/.env.local (NO API key required for self-hosted URLs):
RUNES_MODEL_BASE_URL=http://localhost:8000/v1
RUNES_SLM_MODEL=runes-1-30b
```

