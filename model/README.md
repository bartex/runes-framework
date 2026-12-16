# Runes Model — System-1 `Qwen3-4B` (SFT + RLVR/GRPO + `runes-bench`)

> **Base Model:** `Qwen/Qwen3-4B` (`accounts/fireworks/models/qwen3-4b`, Apache 2.0, **System-1 `enable_thinking=False`** — 6.75× smaller than Grafana's 27B `o11y-1-flash`)  
> **Fireworks Training Shape:** `accounts/fireworks/trainingShapes/qwen3-4b-128k`  
> **Local Training:** Apple Silicon MLX LoRA (`train/mlx_sft.py`, BF16/8-bit on M3/M4 Pro)  
> **Public Hugging Face Release:** `https://huggingface.co/bartdarebel` (`bartdarebel/runes-1-4b`)

## Structure

- `bench/` — `runes-bench`: 24 deterministic multi-domain & spatial-canvas evaluation scenarios (Light + Dark themes) + saved JSON benchmark runs (`Runes SLM` vs `Base Qwen3-4B` vs `Frontier`).
- `dataset/` — Synthetic multi-domain dataset generator (Light + Dark themes, spatial reflow, full-shell DOM surfaces, entities/relations/guards) filtered 100% through TypeScript `verify-cli.ts`.
- `train/` — Fireworks Serverless LoRA (`fireworks_sft.py`), Apple MLX local LoRA (`mlx_sft.py`), and deterministic RLVR/GRPO reward evaluator (`rlvr_evaluator.py`, `R ∈ [0.0, 1.0]`).
- `export/` — Hugging Face `@bartdarebel/runes-1-4b` Model Card & self-hosting recipes (vLLM / Ollama / MLX).
