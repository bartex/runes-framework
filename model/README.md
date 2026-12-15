# Runes Model (`Qwen3-8B` SFT + RLVR/GRPO + `runes-bench`)

> **Base Model:** `Qwen/Qwen3-8B` (`accounts/fireworks/models/qwen3-8b`, Apache 2.0)  
> **Fireworks Training Shape:** `accounts/fireworks/trainingShapes/qwen3-8b-128k`  
> **Public Hugging Face Release:** `https://huggingface.co/bartdarebel` (`bartdarebel/runes-1-8b`)

## Structure

- `bench/` — `runes-bench`: 40 deterministic multi-domain & spatial-canvas evaluation scenarios + saved JSON benchmark runs (`Runes SLM` vs `Base Qwen3-8B` vs `Frontier`).
- `dataset/` — Synthetic dataset generation & `runes.verify()`-filtered JSONL builder for SFT and RLVR.
- `train/` — Fireworks Serverless LoRA SFT & RLVR/GRPO reward evaluator scripts (`R ∈ [0.0, 1.0]` driven by deterministic `runes.verify()` + semantic intent + canvas collision checks).
- `export/` — Hugging Face `@bartdarebel` Model Card & self-hosting recipes (vLLM / Ollama / MLX).
