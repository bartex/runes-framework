# Runes Model — System-1 `Muse Glimmer 30B` (SFT + RLVR + Fireworks SMI + `runes-bench`)

> **Base Model:** `meta-models/Muse-Glimmer-30B` (`accounts/fireworks/models/muse-glimmer-30b`, **Apache 2.0**, 29B dense, 131K context, ViT-G/14 vision encoder, `reasoning_effort: "low"` System-1 mode)  
> **Cloud Training & Serving:** Fireworks Serverless LoRA (`SFT` + `RLVR`) → **Deploy to SMI** ($0/h idle GPU)  
> **Self-Hosting (Zero API Key):** 1-GPU **GGUF Q4_K_M (~17 GB)** + DFlash (~233 tok/s) via vLLM / Ollama / llama.cpp  
> **Public Hugging Face Release:** `https://huggingface.co/bartdarebel/runes-1-30b`

## Structure

- `bench/` — `runes-bench`: **28 deterministic scenarios** across 4 domains × 6 tiers (Spatial Canvas Reflow, Full-Shell Theme/Nav/DOM Surface, Entities+Relations, Backend Guards, Multi-Step Hero Flows, and **T6 Data Discovery & Wiring**) verified 1:1 through `framework/scripts/verify-cli.ts`.
- `dataset/` — Multi-domain SFT & RLVR dataset builder (6 disjoint training domains, Light + Dark themes, Data Discovery & Wiring, 100% filtered by `verify-cli.ts` batch verifier).
- `train/` — Fireworks Serverless LoRA SFT planner/launcher (`fireworks_sft.py`) + deterministic RLVR reward evaluator (`rlvr_evaluator.py`, `R ∈ [0.0, 1.0]`).
- `export/` — Self-hosting (zero API key!) & Hugging Face `@bartdarebel/runes-1-30b` release guide.
