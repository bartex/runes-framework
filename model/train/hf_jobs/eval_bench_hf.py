#!/usr/bin/env python3
"""Generate runes-bench answers on HF Jobs (base Muse Glimmer 30B or the Runes-1 LoRA adapter).

This script only generates the 28 benchmark answers and measures latency and
tokens/s inside the GPU container. Deterministic scoring with the local
TypeScript verify-cli.ts happens afterwards on the developer machine via
`launch_hf.py --score <label>`.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import statistics
import time
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import torch
from huggingface_hub import HfApi, hf_hub_download
from huggingface_hub.errors import RepositoryNotFoundError
from peft import PeftModel
from transformers import AutoModelForImageTextToText, AutoTokenizer

REASONING_CHANNEL_RE = re.compile(
    r"(?:<\|start\|>)?\s*(?:assistant\s+)?to=self\s*<\|message\|>.*?<\|eom\|>",
    re.DOTALL,
)
ASSISTANT_HEADER_RE = re.compile(
    r"^\s*(?:<\|start\|>)?\s*(?:assistant\s+)?to=(?:user|self)\s*<\|message\|>\s*"
)
THINK_RE = re.compile(r"<think>.*?</think>", re.DOTALL)
SPECIAL_TOKEN_RE = re.compile(r"<\|[^>]+\|>")


def clean_output(raw_output: str) -> str:
    text = REASONING_CHANNEL_RE.sub("", raw_output)
    text = THINK_RE.sub("", text)
    text = ASSISTANT_HEADER_RE.sub("", text)
    text = SPECIAL_TOKEN_RE.sub("", text)
    return text.strip()


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Run runes-bench generation on HF Jobs"
    )
    parser.add_argument("--base-model", default="meta-models/Muse-Glimmer-30B")
    parser.add_argument(
        "--adapter", default="none", help="'none' for base model or a PEFT repo id"
    )
    parser.add_argument("--adapter-subdir", default="")
    parser.add_argument("--label", default="base")
    parser.add_argument("--prompts-repo", default="bartdarebel/runes-1-dataset")
    parser.add_argument("--prompts-file", default="eval_bench_prompts.jsonl")
    parser.add_argument("--local-prompts-file", default="")
    parser.add_argument("--output-repo", default="bartdarebel/runes-1-30b")
    parser.add_argument("--output-subdir", default="")
    parser.add_argument("--work-dir", default="/tmp/runes-bench-eval")
    parser.add_argument("--max-new-tokens", type=int, default=2048)
    parser.add_argument("--reasoning-strength", default="low")
    parser.add_argument("--no-push", action="store_true")
    args = parser.parse_args()
    if not args.label:
        parser.error("--label is required")
    return args


def load_token() -> str:
    token = os.environ.get("HF_TOKEN") or os.environ.get("HUGGING_FACE_HUB_TOKEN") or ""
    if not token:
        raise SystemExit("HF_TOKEN is required inside the HF Job")
    return token


def fetch_prompts(args: argparse.Namespace, token: str) -> Path:
    if args.local_prompts_file:
        path = Path(args.local_prompts_file)
        if not path.is_file():
            raise FileNotFoundError(f"Missing local prompts file: {path}")
        return path
    downloaded = hf_hub_download(
        repo_id=args.prompts_repo,
        filename=args.prompts_file,
        repo_type="dataset",
        token=token,
    )
    return Path(downloaded)


def load_prompts(path: Path) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    with path.open("r", encoding="utf-8") as handle:
        for line in handle:
            if line.strip():
                rows.append(json.loads(line))
    return rows


def ensure_private_model_repo(api: HfApi, repo_id: str) -> None:
    try:
        info = api.repo_info(repo_id=repo_id, repo_type="model")
    except RepositoryNotFoundError:
        info = None
    if info is None:
        api.create_repo(repo_id=repo_id, repo_type="model", private=True, exist_ok=True)
        return
    if not getattr(info, "private", False):
        raise RuntimeError(
            f"Output repo {repo_id} exists and is public; refusing to push private eval results there"
        )


def percentile(values: list[float], fraction: float) -> float:
    if not values:
        return 0.0
    ordered = sorted(values)
    index = min(len(ordered) - 1, max(0, int(fraction * (len(ordered) - 1))))
    return ordered[index]


def resolve_eval_upload_path(output_subdir: str, label: str) -> str:
    if output_subdir:
        return output_subdir.strip("/")
    return f"bench/{label}"


def build_eval_summary(
    results: list[dict[str, Any]],
    args: argparse.Namespace,
    *,
    adapter_name: str,
    started_at: str,
    finished_at: str,
    gpu_name: str,
    torch_version: str,
    transformers_version: str,
    peft_version: str,
) -> dict[str, Any]:
    latencies = [item["latency_ms"] for item in results]
    speeds = [item["tokens_per_sec"] for item in results if item["tokens_per_sec"] > 0]
    completion_counts = [item["completion_tokens"] for item in results]
    return {
        "label": args.label,
        "base_model": args.base_model,
        "adapter": adapter_name,
        "prompts_repo": args.prompts_repo,
        "prompts_file": args.prompts_file,
        "reasoning_strength": args.reasoning_strength,
        "max_new_tokens": args.max_new_tokens,
        "started_at": started_at,
        "finished_at": finished_at,
        "total_scenarios": len(results),
        "mean_latency_ms": round(statistics.mean(latencies), 1) if latencies else 0.0,
        "p50_latency_ms": round(statistics.median(latencies), 1) if latencies else 0.0,
        "p95_latency_ms": round(percentile(latencies, 0.95), 1),
        "mean_tokens_per_sec": round(statistics.mean(speeds), 1) if speeds else 0.0,
        "avg_completion_tokens": round(statistics.mean(completion_counts), 1)
        if completion_counts
        else 0.0,
        "total_prompt_tokens": sum(item["prompt_tokens"] for item in results),
        "total_completion_tokens": sum(completion_counts),
        "gpu": gpu_name,
        "torch_version": torch_version,
        "transformers_version": transformers_version,
        "peft_version": peft_version,
        "output_repo": args.output_repo,
        "output_subdir": args.output_subdir,
    }


def build_generation_prompt(
    tokenizer: Any, messages: list[dict[str, Any]], reasoning_strength: str
) -> str:
    return tokenizer.apply_chat_template(
        messages,
        tokenize=False,
        add_generation_prompt=True,
        reasoning_strength=reasoning_strength,
    )


def resolve_eos_ids(tokenizer: Any) -> list[int]:
    eos_ids: list[int] = []
    for stop_token in ("<|eot|>", "<|end_of_text|>"):
        token_id = tokenizer.convert_tokens_to_ids(stop_token)
        if isinstance(token_id, int) and token_id >= 0 and token_id not in eos_ids:
            eos_ids.append(token_id)
    return eos_ids


def generate_bench_outputs(
    model: Any,
    tokenizer: Any,
    prompts: list[dict[str, Any]],
    *,
    label: str,
    max_new_tokens: int,
    reasoning_strength: str,
    device: torch.device,
    out_dir: Path,
) -> list[dict[str, Any]]:
    model.eval()
    eos_ids = resolve_eos_ids(tokenizer)
    pad_token_id = int(tokenizer.pad_token_id)
    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    raw_path = out_dir / "raw_outputs.jsonl"
    results: list[dict[str, Any]] = []

    with raw_path.open("w", encoding="utf-8") as raw_file:
        for index, row in enumerate(prompts, start=1):
            prompt_text = build_generation_prompt(
                tokenizer, row["messages"], reasoning_strength
            )
            encoded = tokenizer(
                prompt_text, add_special_tokens=False, return_tensors="pt"
            )
            input_ids = encoded.input_ids.to(device)
            attention_mask = encoded.attention_mask.to(device)
            prompt_tokens = int(input_ids.shape[1])

            torch.cuda.synchronize()
            start = time.perf_counter()
            with torch.inference_mode():
                output_ids = model.generate(
                    input_ids=input_ids,
                    attention_mask=attention_mask,
                    max_new_tokens=max_new_tokens,
                    do_sample=False,
                    eos_token_id=eos_ids or None,
                    pad_token_id=pad_token_id,
                )
            torch.cuda.synchronize()
            elapsed_ms = (time.perf_counter() - start) * 1000.0

            generated_ids = output_ids[0][prompt_tokens:]
            completion_tokens = int(generated_ids.shape[0])
            raw_output = tokenizer.decode(generated_ids, skip_special_tokens=False)
            text_output = tokenizer.decode(generated_ids, skip_special_tokens=True)
            tokens_per_sec = (
                completion_tokens / (elapsed_ms / 1000.0) if elapsed_ms > 0 else 0.0
            )
            result = {
                "id": row["id"],
                "domain": row.get("domain"),
                "tier": row.get("tier"),
                "title": row.get("title"),
                "raw_output": raw_output,
                "cleaned_output": clean_output(raw_output),
                "text": text_output,
                "latency_ms": round(elapsed_ms, 1),
                "prompt_tokens": prompt_tokens,
                "completion_tokens": completion_tokens,
                "tokens_per_sec": round(tokens_per_sec, 1),
                "label": label,
            }
            results.append(result)
            raw_file.write(json.dumps(result, ensure_ascii=False) + "\n")
            raw_file.flush()
            print(
                json.dumps(
                    {
                        "event": "scenario_done",
                        "index": index,
                        "total": len(prompts),
                        "id": result["id"],
                        "latency_ms": result["latency_ms"],
                        "completion_tokens": completion_tokens,
                        "tokens_per_sec": result["tokens_per_sec"],
                    }
                ),
                flush=True,
            )
    return results


def main() -> int:
    args = parse_args()
    token = load_token()
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    if device.type != "cuda":
        raise SystemExit(
            "No CUDA GPU detected; this script must run on a GPU flavor such as h200"
        )
    started_at = datetime.now(UTC).isoformat()

    prompts_path = fetch_prompts(args, token)
    prompts = load_prompts(prompts_path)
    if not prompts:
        raise SystemExit("No benchmark prompts found")

    tokenizer = AutoTokenizer.from_pretrained(args.base_model, token=token)
    if tokenizer.pad_token_id is None:
        tokenizer.pad_token = tokenizer.eos_token

    model = AutoModelForImageTextToText.from_pretrained(
        args.base_model,
        token=token,
        dtype=torch.bfloat16,
        device_map="auto",
    )
    adapter_name = args.adapter.strip()
    if adapter_name.lower() not in {"", "none"}:
        adapter_subdir = args.adapter_subdir.strip("/")
        model = PeftModel.from_pretrained(
            model,
            adapter_name,
            subfolder=adapter_subdir or None,
            token=token,
        )
        model = model.merge_and_unload()
    model.eval()

    out_dir = Path(args.work_dir) / args.label
    results = generate_bench_outputs(
        model,
        tokenizer,
        prompts,
        label=args.label,
        max_new_tokens=args.max_new_tokens,
        reasoning_strength=args.reasoning_strength,
        device=device,
        out_dir=out_dir,
    )

    summary = build_eval_summary(
        results,
        args,
        adapter_name=adapter_name,
        started_at=started_at,
        finished_at=datetime.now(UTC).isoformat(),
        gpu_name=torch.cuda.get_device_name(0),
        torch_version=torch.__version__,
        transformers_version=__import__("transformers").__version__,
        peft_version=__import__("peft").__version__,
    )
    (out_dir / "summary.json").write_text(
        json.dumps(summary, indent=2), encoding="utf-8"
    )
    print(json.dumps({"event": "eval_finished", **summary}), flush=True)

    if not args.no_push:
        api = HfApi(token=token)
        ensure_private_model_repo(api, args.output_repo)
        path_in_repo = resolve_eval_upload_path(args.output_subdir, args.label)
        api.upload_folder(
            folder_path=str(out_dir),
            repo_id=args.output_repo,
            repo_type="model",
            path_in_repo=path_in_repo,
            commit_message=f"Add runes-bench {args.label} results",
        )
        print(
            json.dumps(
                {
                    "event": "pushed",
                    "repo": args.output_repo,
                    "path_in_repo": path_in_repo,
                }
            ),
            flush=True,
        )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
