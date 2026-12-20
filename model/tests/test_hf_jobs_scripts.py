#!/usr/bin/env python3
"""Local no-GPU tests for the HF Jobs training, eval and launcher scripts."""

from __future__ import annotations

import ast
import importlib.machinery
import importlib.util
import json
import math
import os
import shutil
import subprocess
import sys
import tempfile
import types
import unittest
from pathlib import Path
from unittest.mock import patch

MODEL_ROOT = Path(__file__).resolve().parents[1]
HF_JOBS_DIR = MODEL_ROOT / "train" / "hf_jobs"
if str(HF_JOBS_DIR) not in sys.path:
    sys.path.insert(0, str(HF_JOBS_DIR))
if str(MODEL_ROOT) not in sys.path:
    sys.path.insert(0, str(MODEL_ROOT))


def install_stub(name: str, attrs: dict[str, object]) -> types.ModuleType:
    module = types.ModuleType(name)
    module.__spec__ = importlib.machinery.ModuleSpec(name, None)
    for key, value in attrs.items():
        setattr(module, key, value)
    sys.modules[name] = module
    return module


try:
    import torch as real_torch
except ImportError:
    real_torch = None
    torch_stub = install_stub("torch", {"__version__": "stub", "Tensor": object})
    utils_stub = install_stub("torch.utils", {})
    data_stub = install_stub(
        "torch.utils.data", {"DataLoader": object, "Dataset": object}
    )
    nn_stub = install_stub("torch.nn", {"Parameter": object})
    functional_stub = install_stub("torch.nn.functional", {})
    torch_stub.utils = utils_stub
    utils_stub.data = data_stub
    torch_stub.nn = nn_stub
    nn_stub.functional = functional_stub

try:
    import huggingface_hub as real_huggingface_hub
except ImportError:
    real_huggingface_hub = None
    hub_stub = install_stub(
        "huggingface_hub",
        {"HfApi": object, "hf_hub_download": lambda *args, **kwargs: None},
    )
    errors_stub = install_stub(
        "huggingface_hub.errors",
        {"RepositoryNotFoundError": Exception, "EntryNotFoundError": Exception},
    )
    hub_stub.errors = errors_stub

try:
    import transformers as real_transformers
except ImportError:
    real_transformers = None
    install_stub(
        "transformers",
        {
            "AutoModelForImageTextToText": object,
            "AutoTokenizer": object,
            "get_cosine_schedule_with_warmup": lambda *args, **kwargs: None,
            "__version__": "stub",
        },
    )

try:
    import peft as real_peft
except ImportError:
    real_peft = None
    install_stub(
        "peft",
        {
            "LoraConfig": object,
            "get_peft_model": lambda model, config: model,
            "PeftModel": object,
            "PeftMixedModel": object,
            "PeftConfig": object,
            "__version__": "0.0.0-stub",
        },
    )

import eval_bench_hf
import launch_hf
import merge_publish_hf
import rollout_grpo_hf
import score_bench_hf
import score_grpo_local
import train_grpo_hf
import train_sft_hf

from dataset import build_rlvr_ood

HAS_SCHEDULER = (
    real_torch is not None
    and real_transformers is not None
    and hasattr(real_transformers, "get_cosine_schedule_with_warmup")
)
HAS_TORCH = real_torch is not None


def parse_train_args(argv: list[str]) -> object:
    with patch.object(sys, "argv", ["train_sft_hf.py", *argv]):
        return train_sft_hf.parse_args()


def parse_eval_args(argv: list[str]) -> object:
    with patch.object(sys, "argv", ["eval_bench_hf.py", *argv]):
        return eval_bench_hf.parse_args()


def parse_score_args(argv: list[str]) -> object:
    with patch.object(sys, "argv", ["score_bench_hf.py", *argv]):
        return score_bench_hf.parse_args()


def parse_launch_args(argv: list[str]) -> object:
    with patch.object(sys, "argv", ["launch_hf.py", *argv]):
        return launch_hf.parse_args()


def parse_rollout_args(argv: list[str]) -> object:
    with patch.object(sys, "argv", ["rollout_grpo_hf.py", *argv]):
        return rollout_grpo_hf.parse_args()


def parse_score_grpo_args(argv: list[str]) -> object:
    with patch.object(sys, "argv", ["score_grpo_local.py", *argv]):
        return score_grpo_local.parse_args()


def parse_train_grpo_args(argv: list[str]) -> object:
    with patch.object(sys, "argv", ["train_grpo_hf.py", *argv]):
        return train_grpo_hf.parse_args()


def parse_merge_args(argv: list[str]) -> object:
    with patch.object(sys, "argv", ["merge_publish_hf.py", *argv]):
        return merge_publish_hf.parse_args()


class FakeModel:
    def __init__(self) -> None:
        self.calls: list[tuple[Path, dict[str, object]]] = []

    def save_pretrained(self, out_dir: Path, **kwargs: object) -> None:
        self.calls.append((Path(out_dir), kwargs))


class FakeTokenizer:
    def __init__(self) -> None:
        self.saved_dir: Path | None = None
        self.template_calls: list[tuple[list[dict[str, str]], dict[str, object]]] = []

    def save_pretrained(self, out_dir: Path) -> None:
        self.saved_dir = Path(out_dir)

    def apply_chat_template(
        self, messages: list[dict[str, str]], **kwargs: object
    ) -> str:
        self.template_calls.append((messages, kwargs))
        return "PROMPT"


class FakeApi:
    def __init__(self, info: object | None, missing: bool = False) -> None:
        self.info = info
        self.missing = missing
        self.created: list[dict[str, object]] = []

    def repo_info(self, repo_id: str, repo_type: str) -> object:
        if self.missing:
            raise RuntimeError(f"missing {repo_id}")
        return self.info

    def create_repo(self, **kwargs: object) -> None:
        self.created.append(kwargs)


class TrainScriptTests(unittest.TestCase):
    def test_parse_args_defaults(self) -> None:
        args = parse_train_args([])
        self.assertEqual(args.micro_batch_size, 2)
        self.assertEqual(args.max_steps, 0)
        self.assertEqual(args.epochs, 2)
        self.assertEqual(args.target_modules, train_sft_hf.DEFAULT_TARGET_MODULES)

    def test_parse_args_smoke(self) -> None:
        args = parse_train_args(
            [
                "--micro-batch",
                "2",
                "--max-steps",
                "5",
                "--epochs",
                "1",
                "--output-subdir",
                "smoke",
            ]
        )
        self.assertEqual(args.micro_batch_size, 2)
        self.assertEqual(args.max_steps, 5)
        self.assertEqual(args.epochs, 1)
        self.assertEqual(args.output_subdir, "smoke")

    def test_format_target_modules_accepts_list_and_string(self) -> None:
        modules = ["q_proj", "k_proj", "gate_proj"]
        self.assertEqual(
            train_sft_hf.format_target_modules(modules), "q_proj, k_proj, gate_proj"
        )
        self.assertEqual(
            train_sft_hf.format_target_modules("q_proj, k_proj, gate_proj"),
            "q_proj, k_proj, gate_proj",
        )

    def test_write_model_card_with_list_target_modules(self) -> None:
        args = parse_train_args(["--output-subdir", "smoke"])
        summary = train_sft_hf.build_train_summary(
            args, {"train_rows": 10, "total_steps": 5}
        )
        with tempfile.TemporaryDirectory() as tmp:
            out_dir = Path(tmp)
            train_sft_hf.write_model_card(out_dir, args, summary)
            card = (out_dir / "README.md").read_text(encoding="utf-8")
        expected = "Target modules: q_proj, k_proj, v_proj, o_proj, gate_proj, up_proj, down_proj"
        self.assertIn(expected, card)
        self.assertIn("```json", card)

    def test_write_model_card_with_string_target_modules(self) -> None:
        args = parse_train_args([])
        args.target_modules = "q_proj,k_proj"
        with tempfile.TemporaryDirectory() as tmp:
            out_dir = Path(tmp)
            train_sft_hf.write_model_card(out_dir, args, {"event": "train_finished"})
            card = (out_dir / "README.md").read_text(encoding="utf-8")
        self.assertIn("Target modules: q_proj, k_proj", card)

    def test_build_train_summary_is_json_serializable(self) -> None:
        args = parse_train_args(["--max-steps", "5", "--output-subdir", "smoke"])
        summary = train_sft_hf.build_train_summary(
            args,
            {
                "train_rows": 3179,
                "total_steps": 5,
                "final_val_loss": 0.2416,
                "torch_version": "2.15.0",
            },
        )
        encoded = json.dumps(summary)
        decoded = json.loads(encoded)
        self.assertEqual(decoded["event"], "train_finished")
        self.assertEqual(decoded["target_modules"], train_sft_hf.DEFAULT_TARGET_MODULES)
        self.assertEqual(decoded["total_steps"], 5)

    def test_resolve_train_upload_path(self) -> None:
        self.assertEqual(train_sft_hf.resolve_train_upload_path(""), "")
        self.assertEqual(train_sft_hf.resolve_train_upload_path("smoke"), "smoke")
        self.assertEqual(train_sft_hf.resolve_train_upload_path("/smoke/"), "smoke")

    def test_logging_steps_for_small_and_large_runs(self) -> None:
        self.assertEqual(train_sft_hf.resolve_logging_steps(10, 5), 1)
        self.assertEqual(train_sft_hf.resolve_logging_steps(10, 10), 1)
        self.assertEqual(train_sft_hf.resolve_logging_steps(10, 398), 10)
        for step in range(1, 6):
            self.assertTrue(train_sft_hf.should_log_step(step, 5, 10))
        self.assertFalse(train_sft_hf.should_log_step(1, 398, 10))
        self.assertTrue(train_sft_hf.should_log_step(10, 398, 10))
        self.assertTrue(train_sft_hf.should_log_step(398, 398, 10))

    def test_save_adapter_uses_adapter_only_flags(self) -> None:
        model = FakeModel()
        tokenizer = FakeTokenizer()
        with tempfile.TemporaryDirectory() as tmp:
            out_dir = Path(tmp) / "adapter"
            train_sft_hf.save_adapter(model, tokenizer, out_dir)
        self.assertEqual(model.calls[0][0], out_dir)
        self.assertEqual(
            model.calls[0][1],
            {"save_only_model": True, "save_embedding_layers": False},
        )
        self.assertEqual(tokenizer.saved_dir, out_dir)

    def test_ensure_private_model_repo(self) -> None:
        private_info = types.SimpleNamespace(private=True)
        public_info = types.SimpleNamespace(private=False)
        api = FakeApi(private_info)
        train_sft_hf.ensure_private_model_repo(api, "bartdarebel/runes-1-30b")
        self.assertEqual(api.created, [])
        with self.assertRaises(RuntimeError):
            train_sft_hf.ensure_private_model_repo(FakeApi(public_info), "repo")
        missing_api = FakeApi(None)
        with patch.object(train_sft_hf, "RepositoryNotFoundError", RuntimeError):
            missing_api.repo_info = lambda repo_id, repo_type: _raise_missing(repo_id)
            train_sft_hf.ensure_private_model_repo(
                missing_api, "bartdarebel/runes-1-30b"
            )
        self.assertEqual(missing_api.created[0]["private"], True)

    @unittest.skipUnless(HAS_SCHEDULER, "requires local torch and transformers")
    def test_last_step_lr_is_nonzero_before_optimizer_step(self) -> None:
        parameter = real_torch.nn.Parameter(real_torch.zeros(1))
        optimizer = real_torch.optim.AdamW([parameter], lr=6e-5)
        scheduler = real_transformers.get_cosine_schedule_with_warmup(
            optimizer, num_warmup_steps=0, num_training_steps=5
        )
        lrs = []
        for _ in range(5):
            lrs.append(train_sft_hf.current_lr(scheduler))
            optimizer.step()
            scheduler.step()
        self.assertTrue(all(lr > 0 for lr in lrs))
        self.assertGreater(lrs[0], lrs[-1])
        self.assertEqual(train_sft_hf.current_lr(scheduler), 0.0)


def _raise_missing(repo_id: str) -> None:
    raise RuntimeError(f"missing {repo_id}")


class EvalScriptTests(unittest.TestCase):
    def test_parse_args_defaults_and_custom(self) -> None:
        args = parse_eval_args([])
        self.assertEqual(args.adapter, "none")
        self.assertEqual(args.label, "base")
        self.assertEqual(args.reasoning_strength, "low")
        self.assertEqual(args.max_new_tokens, 2048)
        custom = parse_eval_args(
            ["--adapter", "bartdarebel/runes-1-30b", "--label", "sft"]
        )
        self.assertEqual(custom.adapter, "bartdarebel/runes-1-30b")
        self.assertEqual(custom.label, "sft")

    def test_resolve_eval_upload_path(self) -> None:
        self.assertEqual(
            eval_bench_hf.resolve_eval_upload_path("", "base"), "bench/base"
        )
        self.assertEqual(
            eval_bench_hf.resolve_eval_upload_path("/bench/sft/", "sft"), "bench/sft"
        )
        self.assertEqual(
            eval_bench_hf.resolve_eval_upload_path("smoke", "base"), "smoke"
        )

    def test_build_generation_prompt_passes_template_flags(self) -> None:
        tokenizer = FakeTokenizer()
        messages = [{"role": "system", "content": "s"}]
        prompt = eval_bench_hf.build_generation_prompt(tokenizer, messages, "low")
        self.assertEqual(prompt, "PROMPT")
        _, kwargs = tokenizer.template_calls[0]
        self.assertEqual(kwargs["tokenize"], False)
        self.assertEqual(kwargs["add_generation_prompt"], True)
        self.assertEqual(kwargs["reasoning_strength"], "low")

    def test_build_eval_summary_post_processing(self) -> None:
        args = parse_eval_args(["--label", "sft", "--adapter", "repo/adapter"])
        results = [
            {
                "id": "s1",
                "latency_ms": 100.0,
                "prompt_tokens": 1000,
                "completion_tokens": 100,
                "tokens_per_sec": 50.0,
            },
            {
                "id": "s2",
                "latency_ms": 300.0,
                "prompt_tokens": 1200,
                "completion_tokens": 200,
                "tokens_per_sec": 70.0,
            },
        ]
        summary = eval_bench_hf.build_eval_summary(
            results,
            args,
            adapter_name="repo/adapter",
            started_at="2026-12-16T00:00:00+00:00",
            finished_at="2026-12-16T00:01:00+00:00",
            gpu_name="NVIDIA H200",
            torch_version="2.15.0",
            transformers_version="5.27.1",
            peft_version="0.22.0",
        )
        decoded = json.loads(json.dumps(summary))
        self.assertEqual(decoded["label"], "sft")
        self.assertEqual(decoded["adapter"], "repo/adapter")
        self.assertEqual(decoded["total_scenarios"], 2)
        self.assertEqual(decoded["mean_latency_ms"], 200.0)
        self.assertEqual(decoded["p50_latency_ms"], 200.0)
        self.assertEqual(decoded["p95_latency_ms"], 100.0)
        self.assertEqual(decoded["mean_tokens_per_sec"], 60.0)
        self.assertEqual(decoded["avg_completion_tokens"], 150.0)
        self.assertEqual(decoded["total_prompt_tokens"], 2200)
        self.assertEqual(decoded["total_completion_tokens"], 300)
        self.assertEqual(decoded["gpu"], "NVIDIA H200")
        self.assertEqual(decoded["output_repo"], launch_hf.OUTPUT_REPO)

    def test_build_eval_summary_handles_empty_results(self) -> None:
        args = parse_eval_args(["--label", "base"])
        summary = eval_bench_hf.build_eval_summary(
            [],
            args,
            adapter_name="none",
            started_at="a",
            finished_at="b",
            gpu_name="g",
            torch_version="t",
            transformers_version="tr",
            peft_version="p",
        )
        self.assertEqual(summary["total_scenarios"], 0)
        self.assertEqual(summary["mean_latency_ms"], 0.0)
        self.assertEqual(summary["p95_latency_ms"], 0.0)

    def test_percentile(self) -> None:
        self.assertEqual(eval_bench_hf.percentile([], 0.95), 0.0)
        self.assertEqual(eval_bench_hf.percentile([10.0, 20.0, 30.0], 0.5), 20.0)
        self.assertEqual(eval_bench_hf.percentile([10.0, 20.0, 30.0], 0.95), 20.0)

    def test_ensure_private_model_repo_refuses_public(self) -> None:
        public_info = types.SimpleNamespace(private=False)
        with self.assertRaises(RuntimeError):
            eval_bench_hf.ensure_private_model_repo(
                FakeApi(public_info), "bartdarebel/runes-1-30b"
            )


class ScoreScriptTests(unittest.TestCase):
    def test_parse_args_and_subdir(self) -> None:
        args = parse_score_args(["--label", "base"])
        self.assertEqual(args.label, "base")
        self.assertEqual(
            score_bench_hf.resolve_results_subdir("", "base"), "bench/base"
        )
        self.assertEqual(
            score_bench_hf.resolve_results_subdir("/bench/sft/", "sft"), "bench/sft"
        )

    def test_clean_output_strips_assistant_and_reasoning_headers(self) -> None:
        cases = [
            (
                ' to=user<|message|>{"ops":[]}<|eot|>',
                '{"ops":[]}',
            ),
            (
                ' to=self<|message|>thinking<|eom|> to=user<|message|>{"ops":[]}<|eot|>',
                '{"ops":[]}',
            ),
            (
                (
                    "<|start|>assistant to=self<|message|>thinking<|eom|>"
                    '<|start|>assistant to=user<|message|>{"ops":[]}<|eot|>'
                ),
                '{"ops":[]}',
            ),
            (
                '<think>draft</think>```json\n{"ops":[]}\n```',
                '```json\n{"ops":[]}\n```',
            ),
        ]
        for raw, expected in cases:
            with self.subTest(raw=raw):
                self.assertEqual(score_bench_hf.clean_output(raw), expected)

    def test_load_raw_outputs_from_local_file(self) -> None:
        args = parse_score_args(["--label", "base", "--results-file", "placeholder"])
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "raw_outputs.jsonl"
            path.write_text('{"id":"a"}\n{"id":"b"}\n', encoding="utf-8")
            args.results_file = str(path)
            rows = score_bench_hf.load_raw_outputs(args)
        self.assertEqual([row["id"] for row in rows], ["a", "b"])


class LaunchScriptTests(unittest.TestCase):
    def test_parse_args_modes(self) -> None:
        self.assertTrue(parse_launch_args(["--plan"]).plan)
        self.assertTrue(parse_launch_args(["--smoke-sft", "--detach"]).smoke_sft)
        self.assertEqual(parse_launch_args(["--train-sft", "--epochs", "1"]).epochs, 1)
        self.assertEqual(parse_launch_args(["--score", "base"]).score, "base")
        self.assertEqual(
            parse_launch_args(["--plan", "--micro-batch", "4"]).micro_batch, 4
        )

    def test_job_commands_include_env_and_smoke_flags(self) -> None:
        with patch.object(
            launch_hf.shutil, "which", return_value="/Users/bart/.local/bin/hf"
        ):
            smoke_args = parse_launch_args(["--smoke-sft", "--detach"])
            smoke_cmd = launch_hf.job_command("smoke-sft", smoke_args)
            train_args = parse_launch_args(["--train-sft", "--detach", "--epochs", "1"])
            train_cmd = launch_hf.job_command("train-sft", train_args)
            eval_base_args = parse_launch_args(["--eval-base", "--detach"])
            eval_base_cmd = launch_hf.job_command("eval-base", eval_base_args)
            eval_sft_args = parse_launch_args(["--eval-sft", "--detach"])
            eval_sft_cmd = launch_hf.job_command("eval-sft", eval_sft_args)

        for command in (smoke_cmd, train_cmd, eval_base_cmd, eval_sft_cmd):
            self.assertIn("PYTORCH_CUDA_ALLOC_CONF=expandable_segments:True", command)
            self.assertIn("HF_HOME=/tmp/hf", command)
            self.assertIn("--detach", command)
            self.assertIn("--flavor", command)
            self.assertEqual(command[command.index("--flavor") + 1], "h200")

        self.assertIn("--timeout", smoke_cmd)
        self.assertEqual(smoke_cmd[smoke_cmd.index("--timeout") + 1], "20m")
        self.assertIn("--max-steps", smoke_cmd)
        self.assertEqual(smoke_cmd[smoke_cmd.index("--max-steps") + 1], "5")
        self.assertIn("--micro-batch", smoke_cmd)
        self.assertEqual(smoke_cmd[smoke_cmd.index("--micro-batch") + 1], "2")
        self.assertIn("--output-subdir", smoke_cmd)
        self.assertEqual(smoke_cmd[smoke_cmd.index("--output-subdir") + 1], "smoke")
        self.assertTrue(smoke_cmd[0].endswith("/hf"))
        self.assertIn("--epochs", train_cmd)
        self.assertEqual(train_cmd[train_cmd.index("--epochs") + 1], "1")
        self.assertNotIn("--max-steps", train_cmd)
        self.assertTrue(
            any(part.endswith("eval_bench_hf.py") for part in eval_base_cmd)
        )
        self.assertTrue(any(part.endswith("eval_bench_hf.py") for part in eval_sft_cmd))

    def test_yes_flag_skips_confirmation(self) -> None:
        default_args = parse_launch_args(["--smoke-sft", "--detach"])
        self.assertFalse(default_args.yes)
        accepted_args = parse_launch_args(["--smoke-sft", "--detach", "--yes"])
        self.assertTrue(accepted_args.yes)
        short_args = parse_launch_args(["--smoke-sft", "--detach", "-y"])
        self.assertTrue(short_args.yes)
        plan = {
            "jobs": {
                "job_smoke_sft": {
                    "flavor": "h200",
                    "usd_per_hour": 5.0,
                    "timeout_hours": 0.33,
                    "estimated_hours_range": [0.08, 0.16],
                    "estimated_cost_usd_range": [0.4, 0.8],
                    "max_cost_usd_at_timeout": 1.67,
                }
            }
        }
        with (
            patch.object(launch_hf, "load_hf_token", return_value="test-token"),
            patch.object(
                launch_hf, "job_command", return_value=["hf", "jobs", "uv", "run"]
            ),
            patch.object(
                launch_hf,
                "confirm_or_abort",
                side_effect=AssertionError("confirmation must be skipped"),
            ),
            patch.object(
                launch_hf.subprocess,
                "run",
                return_value=types.SimpleNamespace(returncode=0),
            ) as run_mock,
        ):
            code = launch_hf.submit_job("smoke-sft", accepted_args, plan)
        self.assertEqual(code, 0)
        run_mock.assert_called_once()
        with (
            patch.object(launch_hf, "load_hf_token", return_value="test-token"),
            patch.object(
                launch_hf, "job_command", return_value=["hf", "jobs", "uv", "run"]
            ),
            patch.object(launch_hf, "confirm_or_abort") as confirm_mock,
            patch.object(
                launch_hf.subprocess,
                "run",
                return_value=types.SimpleNamespace(returncode=0),
            ),
        ):
            launch_hf.submit_job("smoke-sft", default_args, plan)
        confirm_mock.assert_called_once()

    def test_build_plan_with_stubbed_dataset(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            out_dir = Path(tmp)
            (out_dir / "sft_train.jsonl").write_text('{"a":1}\n' * 16, encoding="utf-8")
            (out_dir / "sft_val.jsonl").write_text('{"a":1}\n' * 2, encoding="utf-8")
            (out_dir / "rlvr_prompts.jsonl").write_text('{"a":1}\n', encoding="utf-8")
            (out_dir / "eval_bench_prompts.jsonl").write_text(
                '{"a":1}\n' * 28, encoding="utf-8"
            )
            prices = {"h200": 5.0, "a100-large": 2.5, "l40sx4": 8.3}
            args = parse_launch_args(["--plan"])
            with (
                patch.object(launch_hf, "DATASET_OUT_DIR", out_dir),
                patch.object(
                    launch_hf, "hardware_prices", return_value=(prices, "test")
                ),
                patch.object(launch_hf, "compute_token_stats", return_value=None),
            ):
                plan = launch_hf.build_plan(args)
        self.assertIn("job_smoke_sft", plan["jobs"])
        self.assertEqual(plan["jobs"]["job_smoke_sft"]["flavor"], "h200")
        self.assertEqual(plan["training"]["micro_batch_size"], 2)
        self.assertEqual(plan["training"]["grad_accum"], 8)
        self.assertTrue(plan["total"]["fits_budget"])


class FakeChatTokenizer:
    def apply_chat_template(
        self,
        messages: list[dict[str, str]],
        *,
        tokenize: bool = False,
        add_generation_prompt: bool = False,
        reasoning_strength: str | None = None,
    ) -> str:
        base = "|".join(
            message["content"] for message in messages if message["role"] != "assistant"
        )
        if add_generation_prompt:
            return base
        return f"{base}|A|{messages[-1]['content']}"

    def __call__(self, text: str, add_special_tokens: bool = False) -> object:
        return types.SimpleNamespace(input_ids=[ord(char) for char in text])


class LaunchGrpoTests(unittest.TestCase):
    def test_eval_labels_are_not_swapped(self) -> None:
        with patch.object(
            launch_hf.shutil, "which", return_value="/Users/bart/.local/bin/hf"
        ):
            base_cmd = launch_hf.job_command(
                "eval-base", parse_launch_args(["--eval-base"])
            )
            sft_cmd = launch_hf.job_command(
                "eval-sft", parse_launch_args(["--eval-sft"])
            )
            grpo_cmd = launch_hf.job_command(
                "eval-grpo", parse_launch_args(["--eval-grpo"])
            )
        self.assertEqual(base_cmd[base_cmd.index("--label") + 1], "base")
        self.assertEqual(sft_cmd[sft_cmd.index("--label") + 1], "sft")
        self.assertEqual(grpo_cmd[grpo_cmd.index("--label") + 1], "grpo")
        self.assertEqual(grpo_cmd[grpo_cmd.index("--adapter-subdir") + 1], "grpo")
        self.assertEqual(sft_cmd[sft_cmd.index("--name") + 1], "runes-eval-sft")
        self.assertEqual(grpo_cmd[grpo_cmd.index("--name") + 1], "runes-eval-grpo")

    def test_grpo_and_merge_job_commands(self) -> None:
        with patch.object(
            launch_hf.shutil, "which", return_value="/Users/bart/.local/bin/hf"
        ):
            rollout_cmd = launch_hf.job_command(
                "rollout-grpo", parse_launch_args(["--rollout-grpo", "--detach"])
            )
            train_cmd = launch_hf.job_command(
                "train-grpo", parse_launch_args(["--train-grpo", "--detach"])
            )
            merge_cmd = launch_hf.job_command(
                "merge-bf16", parse_launch_args(["--merge-bf16", "--detach"])
            )
            merge_sft_cmd = launch_hf.job_command(
                "merge-bf16",
                parse_launch_args(["--merge-bf16", "--detach", "--adapter-subdir", ""]),
            )
        for command in (rollout_cmd, train_cmd, merge_cmd):
            self.assertIn("PYTORCH_CUDA_ALLOC_CONF=expandable_segments:True", command)
            self.assertIn("HF_HOME=/tmp/hf", command)
            self.assertIn("--detach", command)
            self.assertEqual(command[command.index("--flavor") + 1], "h200")
        self.assertTrue(
            any(part.endswith("rollout_grpo_hf.py") for part in rollout_cmd)
        )
        self.assertEqual(rollout_cmd[rollout_cmd.index("--timeout") + 1], "90m")
        self.assertEqual(rollout_cmd[rollout_cmd.index("--group-size") + 1], "4")
        self.assertEqual(rollout_cmd[rollout_cmd.index("--temperature") + 1], "0.7")
        self.assertEqual(rollout_cmd[rollout_cmd.index("--top-p") + 1], "0.95")
        self.assertEqual(rollout_cmd[rollout_cmd.index("--max-new-tokens") + 1], "1024")
        self.assertEqual(rollout_cmd[rollout_cmd.index("--batch-size") + 1], "16")
        self.assertEqual(rollout_cmd[rollout_cmd.index("--save-every") + 1], "200")
        self.assertEqual(rollout_cmd[rollout_cmd.index("--output-subdir") + 1], "grpo")
        self.assertTrue(any(part.endswith("train_grpo_hf.py") for part in train_cmd))
        self.assertEqual(train_cmd[train_cmd.index("--timeout") + 1], "60m")
        self.assertEqual(train_cmd[train_cmd.index("--learning-rate") + 1], "4e-06")
        self.assertEqual(train_cmd[train_cmd.index("--beta-kl") + 1], "0.04")
        self.assertEqual(train_cmd[train_cmd.index("--micro-batch") + 1], "2")
        self.assertEqual(train_cmd[train_cmd.index("--eval-label") + 1], "grpo")
        self.assertEqual(
            train_cmd[train_cmd.index("--dataset-file") + 1], "grpo_scored.jsonl"
        )
        self.assertTrue(any(part.endswith("merge_publish_hf.py") for part in merge_cmd))
        self.assertEqual(merge_cmd[merge_cmd.index("--timeout") + 1], "45m")
        self.assertEqual(merge_cmd[merge_cmd.index("--adapter-subdir") + 1], "grpo")
        self.assertEqual(
            merge_cmd[merge_cmd.index("--lora-repo") + 1], launch_hf.LORA_REPO
        )
        self.assertNotIn("--adapter-subdir", merge_sft_cmd)
        self.assertNotIn("--adapter-subdir", rollout_cmd)
        self.assertNotIn("--adapter-subdir", train_cmd)
        self.assertNotIn("--lora-output-repo", train_cmd)

    def test_all_job_commands_have_no_empty_arguments(self) -> None:
        cases = [
            ("eval-base", ["--eval-base"]),
            ("eval-sft", ["--eval-sft"]),
            ("eval-grpo", ["--eval-grpo"]),
            ("smoke-sft", ["--smoke-sft"]),
            ("train-sft", ["--train-sft"]),
            ("rollout-grpo", ["--rollout-grpo"]),
            ("train-grpo", ["--train-grpo"]),
            ("merge-bf16", ["--merge-bf16"]),
            ("merge-bf16", ["--merge-bf16", "--adapter-subdir", ""]),
        ]
        with patch.object(
            launch_hf.shutil, "which", return_value="/Users/bart/.local/bin/hf"
        ):
            for action, argv in cases:
                args = parse_launch_args([*argv, "--detach"])
                command = launch_hf.job_command(action, args)
                self.assertTrue(
                    all(len(arg) >= 1 for arg in command),
                    msg=f"empty argument in {action}: {command}",
                )

    def test_plan_includes_grpo_and_merge_jobs(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            out_dir = Path(tmp)
            (out_dir / "sft_train.jsonl").write_text('{"a":1}\n' * 16, encoding="utf-8")
            (out_dir / "sft_val.jsonl").write_text('{"a":1}\n' * 2, encoding="utf-8")
            (out_dir / "rlvr_prompts.jsonl").write_text('{"a":1}\n', encoding="utf-8")
            (out_dir / "eval_bench_prompts.jsonl").write_text(
                '{"a":1}\n' * 28, encoding="utf-8"
            )
            prices = {"h200": 5.0, "a100-large": 2.5, "l40sx4": 8.3}
            with (
                patch.object(launch_hf, "DATASET_OUT_DIR", out_dir),
                patch.object(
                    launch_hf, "hardware_prices", return_value=(prices, "test")
                ),
                patch.object(launch_hf, "compute_token_stats", return_value=None),
            ):
                plan = launch_hf.build_plan(parse_launch_args(["--plan"]))
        for key in ("job_3_rollout_grpo", "job_4_train_grpo", "job_5_merge_bf16"):
            self.assertIn(key, plan["jobs"])
        self.assertTrue(plan["total"]["fits_budget"])

    def test_score_compare_labels_and_grpo(self) -> None:
        args = parse_launch_args(
            ["--score", "grpo", "--compare-labels", "base,sft,grpo"]
        )
        self.assertEqual(args.score, "grpo")
        self.assertEqual(args.compare_labels, "base,sft,grpo")
        with patch.object(launch_hf.subprocess, "run") as run_mock:
            run_mock.return_value = types.SimpleNamespace(returncode=0)
            launch_hf.score_results(args)
        command = run_mock.call_args.args[0]
        self.assertIn("--compare-labels", command)
        self.assertEqual(
            command[command.index("--compare-labels") + 1], "base,sft,grpo"
        )


class ScoreGrpoTests(unittest.TestCase):
    def make_verify_result(
        self,
        ok: bool = True,
        schema: bool = True,
        applied_graph: dict[str, object] | None = None,
    ) -> types.SimpleNamespace:
        checks = [{"name": "schema", "status": "passed" if schema else "failed"}]
        errors = (
            []
            if ok
            else [{"check": "layout", "code": "overlap", "path": "/", "message": "bad"}]
        )
        return types.SimpleNamespace(
            ok=ok,
            verification={"checks": checks, "errors": errors},
            applied_graph=applied_graph,
            error=None,
        )

    def test_parse_args_defaults(self) -> None:
        args = parse_score_grpo_args([])
        self.assertEqual(args.group_size, 4)
        self.assertEqual(args.min_std, 1e-6)
        self.assertEqual(args.rollout_subdir, "grpo")
        self.assertEqual(args.verify_chunk_size, 100)

    def test_score_components_full_success(self) -> None:
        parsed = {"summary": "ok", "ops": [{"op": "a"}, {"op": "b"}]}
        result = score_grpo_local.score_components(
            parsed, True, self.make_verify_result(), max_expected_ops=2
        )
        self.assertEqual(result["reward"], 1.0)
        self.assertTrue(result["json_valid"])
        self.assertTrue(result["verify_ok"])
        self.assertTrue(result["non_empty"])
        self.assertTrue(result["parsimony_ok"])

    def test_score_components_penalizes_extra_ops(self) -> None:
        parsed = {
            "summary": "ok",
            "ops": [{"op": "a"}, {"op": "b"}, {"op": "c"}, {"op": "d"}],
        }
        result = score_grpo_local.score_components(
            parsed, True, self.make_verify_result(), max_expected_ops=2
        )
        self.assertFalse(result["parsimony_ok"])
        self.assertEqual(result["parsimony_ratio"], 0.0)
        self.assertEqual(result["reward"], 0.95)

    def test_score_components_empty_and_unparsed(self) -> None:
        empty = score_grpo_local.score_components(
            {"summary": "", "ops": []},
            True,
            self.make_verify_result(),
            max_expected_ops=2,
        )
        self.assertFalse(empty["non_empty"])
        self.assertIn("empty_diff", empty["errors"])
        self.assertLess(empty["reward"], 1.0)
        unparsed = score_grpo_local.score_components(None, False, None, 2)
        self.assertEqual(unparsed["reward"], 0.0)
        self.assertEqual(unparsed["errors"], ["output_not_json"])

    def test_score_components_verify_failure(self) -> None:
        parsed = {"summary": "ok", "ops": [{"op": "a"}]}
        result = score_grpo_local.score_components(
            parsed, True, self.make_verify_result(ok=False), max_expected_ops=2
        )
        self.assertFalse(result["verify_ok"])
        self.assertEqual(result["reward"], 0.15)
        self.assertTrue(result["errors"])

    def test_group_advantages_filter_zero_variance(self) -> None:
        rows = [
            {"id": "p1", "rollout_index": 0, "reward": 1.0},
            {"id": "p1", "rollout_index": 1, "reward": 0.0},
            {"id": "p1", "rollout_index": 2, "reward": 1.0},
            {"id": "p1", "rollout_index": 3, "reward": 0.0},
            {"id": "p2", "rollout_index": 0, "reward": 0.5},
            {"id": "p2", "rollout_index": 1, "reward": 0.5},
            {"id": "p2", "rollout_index": 2, "reward": 0.5},
            {"id": "p2", "rollout_index": 3, "reward": 0.5},
        ]
        kept, stats = score_grpo_local.compute_group_advantages(
            rows, group_size=4, min_std=1e-6
        )
        self.assertEqual(len(kept), 4)
        self.assertEqual(stats["groups_total"], 2)
        self.assertEqual(stats["groups_with_variance"], 1)
        self.assertEqual(stats["groups_zero_variance"], 1)
        self.assertEqual(stats["kept_rollouts"], 4)
        self.assertEqual(stats["dropped_rollouts"], 4)
        self.assertAlmostEqual(kept[0]["advantage"], 1.0, places=4)
        self.assertAlmostEqual(kept[1]["advantage"], -1.0, places=4)
        self.assertEqual(kept[0]["group_mean"], 0.5)
        self.assertEqual(kept[0]["group_std"], 0.5)

    def test_score_rollouts_batches_verify_and_builds_messages(self) -> None:
        prompt = {
            "id": "p1",
            "domain": "d",
            "tier": "T4",
            "messages": [
                {"role": "system", "content": "sys"},
                {"role": "user", "content": "user"},
            ],
            "graph": {"id": "g"},
            "metrics": ["m"],
            "records": [],
            "max_expected_ops": 2,
        }
        rollouts = [
            {
                "id": "p1",
                "rollout_index": 0,
                "raw_output": '{"summary":"ok","ops":[{"op":"a"}]}',
                "cleaned_output": '{"summary":"ok","ops":[{"op":"a"}]}',
            },
            {
                "id": "p1",
                "rollout_index": 1,
                "raw_output": "not json",
                "cleaned_output": "not json",
            },
        ]
        calls = []

        def fake_verify(items: list[dict[str, object]]) -> list[types.SimpleNamespace]:
            calls.append(items)
            return [self.make_verify_result() for _ in items]

        scored = score_grpo_local.score_rollouts(
            rollouts,
            {"p1": prompt},
            verify_chunk_size=10,
            verify_fn=fake_verify,
        )
        self.assertEqual(len(calls), 1)
        self.assertEqual(len(calls[0]), 1)
        self.assertEqual(len(scored), 2)
        self.assertEqual(scored[0]["reward"], 1.0)
        self.assertEqual(scored[0]["messages"][-1]["role"], "assistant")
        self.assertEqual(scored[1]["reward"], 0.0)
        self.assertEqual(scored[1]["messages"][-1]["content"], "not json")

    def test_build_stats_keys(self) -> None:
        scored = [
            {
                "id": "p1",
                "reward": 1.0,
                "json_valid": True,
                "pure_json": True,
                "verify_ok": True,
                "non_empty": True,
                "parsimony_ok": True,
            },
            {
                "id": "p1",
                "reward": 0.0,
                "json_valid": False,
                "pure_json": False,
                "verify_ok": False,
                "non_empty": False,
                "parsimony_ok": False,
            },
        ]
        kept = [dict(scored[0], advantage=1.0), dict(scored[1], advantage=-1.0)]
        stats = score_grpo_local.build_stats(
            scored,
            kept,
            {
                "groups_total": 1,
                "groups_with_variance": 1,
                "groups_zero_variance": 0,
                "kept_rollouts": 2,
                "dropped_rollouts": 0,
            },
        )
        for key in (
            "pass_rate",
            "verify_pass_rate",
            "groups_with_variance",
            "kept_rollouts",
            "mean_reward",
        ):
            self.assertIn(key, stats)
        self.assertEqual(stats["pass_rate"], 0.5)
        self.assertEqual(stats["verify_pass_rate"], 0.5)
        self.assertEqual(stats["mean_reward"], 0.5)

    def test_ensure_private_dataset_repo_refuses_public(self) -> None:
        public_info = types.SimpleNamespace(private=False)
        with self.assertRaises(RuntimeError):
            score_grpo_local.ensure_private_dataset_repo(
                FakeApi(public_info), "bartdarebel/runes-1-dataset"
            )


class RolloutScriptTests(unittest.TestCase):
    def test_parse_args_defaults(self) -> None:
        args = parse_rollout_args([])
        self.assertEqual(args.group_size, 4)
        self.assertEqual(args.temperature, 0.7)
        self.assertEqual(args.top_p, 0.95)
        self.assertEqual(args.max_new_tokens, 1024)
        self.assertEqual(args.batch_size, 16)
        self.assertEqual(args.save_every, 200)
        self.assertEqual(args.output_subdir, "grpo")
        self.assertEqual(args.output_repo_type, "dataset")

    def test_checkpoint_path_and_trigger(self) -> None:
        self.assertEqual(
            rollout_grpo_hf.resolve_repo_file_path("grpo", "raw_rollouts.jsonl"),
            "grpo/raw_rollouts.jsonl",
        )
        self.assertEqual(
            rollout_grpo_hf.resolve_repo_file_path("/", "raw_rollouts.jsonl"),
            "raw_rollouts.jsonl",
        )
        self.assertFalse(rollout_grpo_hf.should_upload_checkpoint(249, 250, 1000))
        self.assertTrue(rollout_grpo_hf.should_upload_checkpoint(256, 250, 1000))
        self.assertFalse(rollout_grpo_hf.should_upload_checkpoint(1000, 250, 1000))

    def test_upload_rollout_checkpoint(self) -> None:
        uploads: list[dict[str, object]] = []

        class FakeCheckpointApi:
            def upload_file(self, **kwargs: object) -> None:
                uploads.append(kwargs)

        args = parse_rollout_args([])
        rollout_grpo_hf.upload_rollout_checkpoint(
            FakeCheckpointApi(),
            args,
            Path("/tmp/raw_rollouts.jsonl"),
            done=250,
            total=1000,
        )
        self.assertEqual(len(uploads), 1)
        self.assertEqual(uploads[0]["path_in_repo"], "grpo/raw_rollouts.jsonl")
        self.assertEqual(uploads[0]["repo_type"], "dataset")
        self.assertIn("250/1000", str(uploads[0]["commit_message"]))

    def test_build_rollout_tasks_and_trim(self) -> None:
        tasks = rollout_grpo_hf.build_rollout_tasks(2, 4)
        self.assertEqual(len(tasks), 8)
        self.assertEqual(tasks[0], (0, 0))
        self.assertEqual(tasks[3], (0, 3))
        self.assertEqual(tasks[4], (1, 0))
        self.assertEqual(
            rollout_grpo_hf.trim_completion_ids([5, 6, 9, 0, 7], [9], 0),
            ([5, 6, 9], True),
        )
        self.assertEqual(
            rollout_grpo_hf.trim_completion_ids([5, 6, 0, 0], [9], 0),
            ([5, 6], False),
        )

    def test_build_prompt_texts_and_summary(self) -> None:
        tokenizer = FakeTokenizer()
        prompts = [{"messages": [{"role": "user", "content": "hi"}]}]
        texts = rollout_grpo_hf.build_prompt_texts(tokenizer, prompts, "low")
        self.assertEqual(texts, ["PROMPT"])
        _, kwargs = tokenizer.template_calls[0]
        self.assertEqual(kwargs["reasoning_strength"], "low")
        self.assertEqual(kwargs["add_generation_prompt"], True)
        args = parse_rollout_args(["--no-push"])
        rollouts = [
            {
                "completion_tokens": 10,
                "latency_ms": 100.0,
                "tokens_per_sec": 100.0,
                "finish_reason": "eos",
            },
            {
                "completion_tokens": 20,
                "latency_ms": 300.0,
                "tokens_per_sec": 66.0,
                "finish_reason": "max_tokens",
            },
        ]
        summary = rollout_grpo_hf.build_rollout_summary(
            rollouts,
            args,
            prompt_count=1,
            started_at="a",
            finished_at="b",
            gpu_name="H200",
            torch_version="2.15.0",
            transformers_version="5.27.1",
            peft_version="0.22.0",
        )
        decoded = json.loads(json.dumps(summary))
        self.assertEqual(decoded["total_rollouts"], 2)
        self.assertEqual(decoded["mean_completion_tokens"], 15.0)
        self.assertEqual(decoded["eos_finish_rate"], 0.5)
        self.assertEqual(decoded["output_subdir"], "grpo")

    def test_ensure_private_repo_refuses_public(self) -> None:
        with self.assertRaises(RuntimeError):
            rollout_grpo_hf.ensure_private_repo(
                FakeApi(types.SimpleNamespace(private=False)),
                "bartdarebel/runes-1-dataset",
                "dataset",
            )
        missing = FakeApi(None)
        with patch.object(rollout_grpo_hf, "RepositoryNotFoundError", RuntimeError):
            missing.repo_info = lambda repo_id, repo_type: _raise_missing(repo_id)
            rollout_grpo_hf.ensure_private_repo(
                missing, "bartdarebel/runes-1-dataset", "dataset"
            )
        self.assertEqual(missing.created[0]["private"], True)


class TrainGrpoTests(unittest.TestCase):
    def test_parse_args_defaults(self) -> None:
        args = parse_train_grpo_args([])
        self.assertEqual(args.learning_rate, 4e-6)
        self.assertEqual(args.epochs, 2)
        self.assertEqual(args.micro_batch, 2)
        self.assertEqual(args.eff_batch_size, 16)
        self.assertEqual(args.beta_kl, 0.04)
        self.assertEqual(args.clip_eps, 0.2)
        self.assertEqual(args.grad_clip, 1.0)
        self.assertEqual(args.eval_label, "grpo")

    def test_encode_grpo_example_masks_prompt(self) -> None:
        tokenizer = FakeChatTokenizer()
        messages = [
            {"role": "system", "content": "sys"},
            {"role": "user", "content": "user"},
            {"role": "assistant", "content": '{"ok":true}'},
        ]
        encoded = train_grpo_hf.encode_grpo_example(tokenizer, messages, 0.5, "low")
        self.assertIsNotNone(encoded)
        labels = encoded["labels"]
        self.assertTrue(all(label == -100 for label in labels[:8]))
        self.assertTrue(any(label != -100 for label in labels[8:]))
        self.assertEqual(len(labels), len(encoded["input_ids"]))
        self.assertEqual(encoded["advantage"], 0.5)
        self.assertEqual(len(encoded["ref_logprobs"]), len(encoded["input_ids"]))

    def test_summary_and_model_card(self) -> None:
        args = parse_train_grpo_args(["--output-subdir", "grpo"])
        summary = train_grpo_hf.build_grpo_summary(args, {"examples": 10})
        json.dumps(summary)
        with tempfile.TemporaryDirectory() as tmp:
            out_dir = Path(tmp)
            train_grpo_hf.write_grpo_model_card(out_dir, args, summary)
            card = (out_dir / "README.md").read_text(encoding="utf-8")
        self.assertIn("Runes-1 GRPO", card)
        self.assertIn("beta_kl 0.04", card)

    @unittest.skipUnless(HAS_TORCH, "requires local torch")
    def test_gather_completion_logprobs(self) -> None:
        logits = real_torch.zeros((1, 3, 4))
        labels = real_torch.tensor([[-100, 1, 2]])
        values = train_grpo_hf.gather_completion_logprobs(logits, labels)
        expected = real_torch.full((2,), -float(real_torch.log(real_torch.tensor(4.0))))
        self.assertTrue(real_torch.allclose(values, expected, atol=1e-6))

    @unittest.skipUnless(HAS_TORCH, "requires local torch")
    def test_grpo_objective_zero_kl_and_clipping(self) -> None:
        ref = real_torch.tensor([-1.0, -2.0])
        advantages = real_torch.tensor([1.0, 1.0])
        loss, stats = train_grpo_hf.compute_grpo_objective(
            ref.clone(), ref, advantages, beta_kl=0.04, clip_eps=0.2
        )
        self.assertAlmostEqual(float(loss.item()), -1.0, places=6)
        self.assertAlmostEqual(stats["mean_ratio"], 1.0, places=6)
        self.assertAlmostEqual(stats["mean_kl"], 0.0, places=6)
        cur = ref + 0.5
        loss_clip, stats_clip = train_grpo_hf.compute_grpo_objective(
            cur, ref, advantages, beta_kl=0.04, clip_eps=0.2
        )
        self.assertGreater(stats_clip["mean_kl"], 0.0)
        expected_kl = math.exp(-0.5) + 0.5 - 1.0
        self.assertAlmostEqual(
            float(loss_clip.item()), -1.2 + 0.04 * expected_kl, places=5
        )
        negative_adv = real_torch.tensor([-2.0, -2.0])
        loss_neg, _ = train_grpo_hf.compute_grpo_objective(
            ref.clone(), ref, negative_adv, beta_kl=0.04, clip_eps=0.2
        )
        self.assertAlmostEqual(float(loss_neg.item()), 2.0, places=6)


class MergePublishTests(unittest.TestCase):
    def test_parse_args_and_prefix(self) -> None:
        args = parse_merge_args([])
        self.assertEqual(args.adapter_subdir, "")
        self.assertEqual(args.max_shard_size, "5GB")
        self.assertEqual(args.lora_repo, "bartdarebel/runes-1-30b-lora")
        self.assertEqual(merge_publish_hf.resolve_adapter_prefix("grpo"), "grpo/")
        self.assertEqual(merge_publish_hf.resolve_adapter_prefix(""), "")
        self.assertEqual(merge_publish_hf.resolve_adapter_prefix("/grpo/"), "grpo/")

    def test_prepare_lora_copy(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            source_dir = root / "source"
            source_dir.mkdir()
            for name in (
                "adapter_config.json",
                "adapter_model.safetensors",
                "README.md",
            ):
                (source_dir / name).write_text(name, encoding="utf-8")

            def fake_download(
                repo_id: str, filename: str, repo_type: str, token: str
            ) -> str:
                return str(source_dir / filename.removeprefix("grpo/"))

            dest = root / "dest"
            copied = merge_publish_hf.prepare_lora_copy(
                "repo", "grpo", "token", dest, download_fn=fake_download
            )
            self.assertEqual(
                copied,
                ["adapter_config.json", "adapter_model.safetensors", "README.md"],
            )
            self.assertTrue((dest / "adapter_config.json").is_file())

            def missing_readme(
                repo_id: str, filename: str, repo_type: str, token: str
            ) -> str:
                if filename.endswith("README.md"):
                    raise RuntimeError("missing")
                return fake_download(repo_id, filename, repo_type, token)

            dest2 = root / "dest2"
            with patch.object(merge_publish_hf, "EntryNotFoundError", RuntimeError):
                copied2 = merge_publish_hf.prepare_lora_copy(
                    "repo", "", "token", dest2, download_fn=missing_readme
                )
            self.assertEqual(
                copied2, ["adapter_config.json", "adapter_model.safetensors"]
            )

    def test_save_merged_assets(self) -> None:
        class FakeGenConfig:
            def save_pretrained(self, out_dir: Path) -> None:
                (Path(out_dir) / "generation_config.json").write_text(
                    "{}", encoding="utf-8"
                )

        class FakeMergeModel:
            def __init__(self) -> None:
                self.generation_config = FakeGenConfig()
                self.calls: list[tuple[Path, dict[str, object]]] = []

            def save_pretrained(self, out_dir: Path, **kwargs: object) -> None:
                self.calls.append((Path(out_dir), kwargs))
                (Path(out_dir) / "model.safetensors").write_text("x", encoding="utf-8")

        class FakeMergeTokenizer:
            chat_template = "TEMPLATE"

            def save_pretrained(self, out_dir: Path) -> None:
                (Path(out_dir) / "tokenizer_config.json").write_text(
                    "{}", encoding="utf-8"
                )

        model = FakeMergeModel()
        with tempfile.TemporaryDirectory() as tmp:
            merged_dir = Path(tmp) / "merged"
            merge_publish_hf.save_merged_assets(
                model, FakeMergeTokenizer(), merged_dir, max_shard_size="5GB"
            )
            self.assertEqual(
                (merged_dir / "chat_template.jinja").read_text(encoding="utf-8"),
                "TEMPLATE",
            )
            self.assertTrue((merged_dir / "generation_config.json").is_file())
            self.assertTrue((merged_dir / "model.safetensors").is_file())
        self.assertEqual(
            model.calls[0][1],
            {"safe_serialization": True, "max_shard_size": "5GB"},
        )

    def test_summary_and_card(self) -> None:
        args = parse_merge_args([])
        summary = merge_publish_hf.build_merge_summary(args, {"duration_s": 1.0})
        json.dumps(summary)
        with tempfile.TemporaryDirectory() as tmp:
            out_dir = Path(tmp)
            merge_publish_hf.write_merged_model_card(out_dir, args, summary)
            card = (out_dir / "README.md").read_text(encoding="utf-8")
        self.assertIn("merged BF16", card)
        self.assertIn("bartdarebel/runes-1-30b-lora", card)


class ScoreBenchComparisonTests(unittest.TestCase):
    def test_print_comparison_table(self) -> None:
        import contextlib
        import io

        with tempfile.TemporaryDirectory() as tmp:
            out_dir = Path(tmp)
            for label, reward in (("base", 0.9), ("sft", 0.95), ("grpo", 0.97)):
                payload = {
                    "summary": {
                        "label": f"hf_{label}",
                        "total_scenarios": 28,
                        "json_valid_rate": 1.0,
                        "verify_pass_rate": 0.96,
                        "intent_pass_rate": 0.9,
                        "mean_reward": reward,
                        "p50_latency_ms": 10.0,
                        "mean_tokens_per_sec": 20.0,
                        "avg_completion_tokens": 170.0,
                        "by_tier": {"T6": {"mean_reward": reward}},
                    }
                }
                (out_dir / f"20261217T000000Z_hf_{label}.json").write_text(
                    json.dumps(payload), encoding="utf-8"
                )
            buffer = io.StringIO()
            with contextlib.redirect_stdout(buffer):
                score_bench_hf.print_comparison_table(out_dir, ["base", "sft", "grpo"])
            output = buffer.getvalue()
        self.assertIn("runes-bench comparison", output)
        self.assertIn("base", output)
        self.assertIn("sft", output)
        self.assertIn("grpo", output)
        self.assertIn("0.9700", output)


class IntentScoringTests(unittest.TestCase):
    def make_graph(self) -> dict[str, object]:
        return {
            "dashboardBlocks": [
                {
                    "id": "m2_chart",
                    "type": "timeseries",
                    "metricKey": "m2",
                    "position": {"x": 0, "y": 9, "w": 8, "h": 4},
                    "config": {"unit": "kW"},
                },
                {
                    "id": "open_kpi",
                    "type": "kpi",
                    "entityId": "event",
                    "position": {"x": 8, "y": 9, "w": 4, "h": 4},
                    "config": {"aggregate": "count", "where": {"status": "open"}},
                },
            ],
            "entities": [
                {
                    "id": "event",
                    "fields": [
                        {"id": "title", "type": "string", "required": True},
                        {"id": "status", "type": "enum"},
                        {"id": "note", "type": "string"},
                    ],
                },
                {
                    "id": "new_mod",
                    "fields": [
                        {"id": "title", "type": "string", "required": True},
                        {"id": "event_id", "type": "reference", "required": True},
                        {"id": "status", "type": "enum"},
                        {"id": "close_note", "type": "string"},
                    ],
                },
            ],
            "relations": [
                {
                    "id": "new_mod_event",
                    "fromEntity": "new_mod",
                    "fromField": "event_id",
                    "toEntity": "event",
                }
            ],
            "actions": [
                {
                    "id": "close_new_mod",
                    "entityId": "new_mod",
                    "mutationType": "transition",
                    "guards": [
                        {
                            "type": "require_non_empty",
                            "field": "close_note",
                        },
                        {
                            "type": "forbid_when",
                            "field": "status",
                            "equals": "closed",
                        },
                    ],
                },
                {
                    "id": "create_new_mod",
                    "entityId": "new_mod",
                    "mutationType": "create",
                    "guards": [],
                },
            ],
            "navigation": {
                "sidebarPosition": "collapsed",
                "items": [
                    {
                        "id": "events",
                        "label": "Active Events",
                        "badgeEntityId": "event",
                        "badgeStatus": "open",
                    }
                ],
            },
            "surfaces": {
                "block_open_kpi": {"emphasis": "highlight", "hidden": True},
                "nav_events": {"emphasis": "highlight"},
            },
            "theme": {
                "background": "#0b0f14",
                "text": "#e8eef7",
                "accent": "#38bdf8",
                "density": "compact",
            },
        }

    def test_intent_scoring_rewards_ratio(self) -> None:
        graph = self.make_graph()
        parsed = {
            "summary": "ok",
            "ops": [
                {
                    "op": "add_dashboard_block",
                    "block": {"id": "m2_chart", "type": "timeseries"},
                },
                {
                    "op": "add_dashboard_block",
                    "block": {"id": "open_kpi", "type": "kpi"},
                },
            ],
        }
        checks = [
            {
                "type": "has_block_matching",
                "block_type": "timeseries",
                "metricKey": "m2",
                "min_w": 8,
                "min_y": 9,
            },
            {
                "type": "has_block_matching",
                "block_type": "kpi",
                "entityId": "event",
                "where": {"status": "open"},
                "min_w": 4,
            },
            {"type": "new_blocks_same_row", "block_types": ["timeseries", "kpi"]},
        ]
        verify_result = ScoreGrpoTests().make_verify_result(applied_graph=graph)
        result = score_grpo_local.score_components(
            parsed,
            True,
            verify_result,
            max_expected_ops=2,
            intent_checks=checks,
        )
        self.assertEqual(result["intent_passed"], 3)
        self.assertEqual(result["intent_total"], 3)
        self.assertEqual(result["intent_ratio"], 1.0)
        self.assertEqual(result["reward"], 1.0)
        partial_checks = checks + [{"type": "sidebar_position", "value": "left"}]
        partial = score_grpo_local.score_components(
            parsed,
            True,
            verify_result,
            max_expected_ops=2,
            intent_checks=partial_checks,
        )
        self.assertEqual(partial["intent_passed"], 3)
        self.assertEqual(partial["intent_ratio"], 0.75)
        self.assertEqual(partial["reward"], 0.9125)
        self.assertTrue(partial["intent_errors"])

    def test_evaluate_intent_checks_cover_declarative_types(self) -> None:
        graph = self.make_graph()
        parsed = {
            "ops": [
                {"op": "add_entity", "entity": {"id": "new_mod"}},
                {
                    "op": "add_field",
                    "entityId": "event",
                    "field": {
                        "id": "priority_score",
                        "type": "number",
                        "required": True,
                        "defaultValue": 5,
                    },
                },
            ]
        }
        checks = [
            (
                {"type": "has_block_matching", "block_type": "kpi", "metricKey": "m2"},
                False,
            ),
            (
                {
                    "type": "has_block_matching",
                    "block_type": "kpi",
                    "entityId": "event",
                    "where": {"status": "open"},
                },
                True,
            ),
            ({"type": "no_block_matching", "metricKey": "m1"}, True),
            (
                {
                    "type": "blocks_same_row",
                    "metric_keys": ["m2"],
                    "min_count": 1,
                },
                True,
            ),
            (
                {
                    "type": "has_entity_with_relation",
                    "to_entity": "event",
                    "min_fields": 4,
                    "new_entity": True,
                    "require_create_action": True,
                    "require_close_action": True,
                },
                True,
            ),
            (
                {
                    "type": "has_action_matching",
                    "new_entity": True,
                    "mutation_type": "transition",
                    "guard_type": "require_non_empty",
                },
                True,
            ),
            (
                {
                    "type": "has_guard_type",
                    "new_entity": True,
                    "guard_type": "forbid_when",
                    "field": "status",
                    "equals": "closed",
                },
                True,
            ),
            (
                {
                    "type": "added_required_field_with_default",
                    "entity_id": "event",
                    "field_type": "number",
                },
                False,
            ),
            (
                {
                    "type": "nav_item_label",
                    "label": "Active Events",
                    "badge_required": True,
                },
                True,
            ),
            (
                {
                    "type": "surface_check",
                    "target_rune_id": "block_open_kpi",
                    "changes": {"hidden": True, "emphasis": "highlight"},
                },
                True,
            ),
            (
                {"type": "theme_dark_or_light", "mode": "dark", "min_contrast": 4.5},
                True,
            ),
            (
                {"type": "theme_matches", "accent": "#38bdf8", "density": "compact"},
                True,
            ),
            ({"type": "sidebar_position", "value": "collapsed"}, True),
        ]
        for check, expected in checks:
            passed, message = score_grpo_local.evaluate_intent_check(
                check, graph, parsed
            )
            self.assertEqual(passed, expected, msg=f"{check}: {message}")
        entities = graph["entities"]
        entities[0]["fields"].append(
            {
                "id": "priority_score",
                "type": "number",
                "required": True,
                "defaultValue": 5,
            }
        )
        passed, message = score_grpo_local.evaluate_intent_check(
            {
                "type": "added_required_field_with_default",
                "entity_id": "event",
                "field_type": "number",
            },
            graph,
            parsed,
        )
        self.assertTrue(passed, msg=message)

    def test_stats_include_intent_rate_tiers_and_top_errors(self) -> None:
        scored = [
            {
                "id": "p1",
                "tier": "cat_a",
                "reward": 1.0,
                "json_valid": True,
                "pure_json": True,
                "verify_ok": True,
                "non_empty": True,
                "parsimony_ok": True,
                "intent_ratio": 1.0,
                "errors": [],
            },
            {
                "id": "p1",
                "tier": "cat_a",
                "reward": 0.5,
                "json_valid": True,
                "pure_json": True,
                "verify_ok": True,
                "non_empty": True,
                "parsimony_ok": True,
                "intent_ratio": 0.5,
                "errors": ["[intent] missing block"],
            },
            {
                "id": "p2",
                "tier": "cat_b",
                "reward": 0.0,
                "json_valid": False,
                "pure_json": False,
                "verify_ok": False,
                "non_empty": False,
                "parsimony_ok": False,
                "intent_ratio": 0.0,
                "errors": ["output_not_json"],
            },
        ]
        kept = [
            dict(scored[0], advantage=1.0),
            dict(scored[1], advantage=-1.0),
        ]
        stats = score_grpo_local.build_stats(
            scored,
            kept,
            {
                "groups_total": 2,
                "groups_with_variance": 1,
                "groups_zero_variance": 1,
                "kept_rollouts": 2,
                "dropped_rollouts": 1,
                "min_std": 1e-6,
            },
        )
        self.assertEqual(stats["mean_intent_rate"], 0.5)
        self.assertEqual(stats["by_tier"]["cat_a"]["groups_with_variance"], 1)
        self.assertEqual(stats["by_tier"]["cat_a"]["kept_rollouts"], 2)
        self.assertEqual(stats["by_tier"]["cat_b"]["groups_zero_variance"], 1)
        self.assertEqual(stats["top_errors"][0]["count"], 1)


class OodPromptTests(unittest.TestCase):
    def test_ood_generator_disjoint_counts_and_gold_verified(self) -> None:
        examples = build_rlvr_ood.generate_ood_examples()
        self.assertEqual(len(examples), 200)
        ood_domains = {row["domain"] for row in examples}
        self.assertEqual(
            ood_domains,
            {
                "crm_sales",
                "erp_inventory",
                "smart_building",
                "ev_charging",
                "oil_pipeline",
                "wind_offshore",
                "pharma_coldroom",
                "air_cargo",
            },
        )
        sft_domains = {row["id"] for row in build_rlvr_ood.TRAIN_DOMAINS}
        bench_domains = {sc.domain for sc in build_rlvr_ood.RUNES_BENCH_SCENARIOS}
        self.assertEqual(ood_domains & sft_domains, set())
        self.assertEqual(ood_domains & bench_domains, set())
        tier_counts: dict[str, int] = {}
        for row in examples:
            tier_counts[row["tier"]] = tier_counts.get(row["tier"], 0) + 1
        self.assertEqual(tier_counts, build_rlvr_ood.CATEGORY_COUNTS)
        results = build_rlvr_ood.verify_examples(examples)
        self.assertEqual(len(results), 200)
        for example, result in zip(examples, results, strict=True):
            self.assertTrue(result.ok, msg=f"{example['id']}: {result.error}")
            self.assertTrue(example["intent_checks"])
            for check in example["intent_checks"]:
                passed, message = score_grpo_local.evaluate_intent_check(
                    check, result.applied_graph, example["diff"]
                )
                self.assertTrue(
                    passed, msg=f"{example['id']} failed {check}: {message}"
                )
            public = build_rlvr_ood.to_public_row(example)
            self.assertNotIn("diff", public)
            self.assertIn("intent_checks", public)
            self.assertIn("metrics_live:", public["messages"][1]["content"])
            self.assertNotIn(
                "metrics_live: no telemetry", public["messages"][1]["content"]
            )


HF_JOB_SCRIPTS = [
    "train_sft_hf.py",
    "eval_bench_hf.py",
    "rollout_grpo_hf.py",
    "train_grpo_hf.py",
    "merge_publish_hf.py",
]
ALLOWED_THIRD_PARTY_IMPORTS = {
    "torch",
    "huggingface_hub",
    "peft",
    "transformers",
}


class ModalServeTests(unittest.TestCase):
    def test_modal_vllm_constants_and_serve_command(self) -> None:
        serve_path = MODEL_ROOT / "serve" / "modal_vllm.py"
        source = serve_path.read_text(encoding="utf-8")
        ast.parse(source, filename=str(serve_path))
        self.assertNotIn(".pip_install(", source)
        self.assertNotIn("HF_HUB_ENABLE_HF_TRANSFER", source)
        self.assertIn('add_python="3.12"', source)
        self.assertIn('"HF_XET_HIGH_PERFORMANCE": "1"', source)
        self.assertIn("DOWNLOAD_IMAGE", source)
        self.assertIn("uv_pip_install", source)

        class FakeImage:
            def entrypoint(self, *args: object, **kwargs: object) -> FakeImage:
                return self

            def env(self, *args: object, **kwargs: object) -> FakeImage:
                return self

            def uv_pip_install(self, *args: object, **kwargs: object) -> FakeImage:
                return self

            def apt_install(self, *args: object, **kwargs: object) -> FakeImage:
                return self

            def run_commands(self, *args: object, **kwargs: object) -> FakeImage:
                return self

        class FakeVolume:
            def __init__(self, name: str) -> None:
                self.name = name

            @classmethod
            def from_name(cls, name: str, **kwargs: object) -> FakeVolume:
                return cls(name)

            def commit(self) -> None:
                return None

        class FakeSecret:
            def __init__(self, name: str) -> None:
                self.name = name

            @classmethod
            def from_name(cls, name: str) -> FakeSecret:
                return cls(name)

        def passthrough_decorator(*args: object, **kwargs: object) -> object:
            def decorate(func: object) -> object:
                return func

            return decorate

        class FakeApp:
            def __init__(self, name: str) -> None:
                self.name = name

            def function(self, *args: object, **kwargs: object) -> object:
                return passthrough_decorator()

        modal_stub = install_stub(
            "modal",
            {
                "App": FakeApp,
                "Image": types.SimpleNamespace(
                    from_registry=lambda *args, **kwargs: FakeImage(),
                    debian_slim=lambda *args, **kwargs: FakeImage(),
                ),
                "Volume": FakeVolume,
                "Secret": FakeSecret,
                "concurrent": passthrough_decorator,
                "web_server": passthrough_decorator,
                "asgi_app": passthrough_decorator,
            },
        )

        spec = importlib.util.spec_from_file_location("modal_vllm_test", serve_path)
        self.assertIsNotNone(spec)
        self.assertIsNotNone(spec.loader)
        module = importlib.util.module_from_spec(spec)
        with patch.dict(sys.modules, {"modal": modal_stub}):
            spec.loader.exec_module(module)

        self.assertEqual(module.APP_NAME, "runes-1-vllm")
        self.assertEqual(module.MODEL_REPO, "bartdarebel/runes-1-30b")
        self.assertEqual(module.SERVED_MODEL_NAME, "runes-1-30b")
        self.assertEqual(module.VLLM_IMAGE, "vllm/vllm-openai:v0.35.0")
        self.assertEqual(module.GPU_TYPE, "H200")
        self.assertEqual(module.MIN_CONTAINERS, 0)
        self.assertEqual(module.MAX_CONTAINERS, 2)
        self.assertEqual(module.SCALEDOWN_WINDOW, 600)
        self.assertEqual(module.MAX_INPUTS, 16)
        self.assertEqual(module.PORT, 8000)
        self.assertEqual(module.STARTUP_TIMEOUT, 900)
        self.assertEqual(module.MAX_MODEL_LEN, 8192)
        self.assertEqual(module.GPU_MEMORY_UTILIZATION, 0.90)
        self.assertEqual(module.HF_CACHE_VOLUME, "runes-hf-cache")
        self.assertEqual(module.HF_CACHE_MOUNT, "/root/.cache/huggingface")
        self.assertEqual(module.VLLM_CACHE_VOLUME, "runes-vllm-cache")
        self.assertEqual(module.VLLM_CACHE_MOUNT, "/root/.cache/vllm")
        self.assertEqual(module.HF_SECRET_NAME, "runes-hf-secret")
        self.assertTrue(callable(module.serve))
        self.assertTrue(callable(module.download_weights))

        command = module.build_serve_command()
        self.assertEqual(command[:3], ["vllm", "serve", "bartdarebel/runes-1-30b"])
        self.assertEqual(
            module.VLLM_BINARIES, ("/opt/venv/bin/vllm", "/usr/local/bin/vllm")
        )
        custom_command = module.build_serve_command("/opt/venv/bin/vllm")
        self.assertEqual(
            custom_command[:3],
            ["/opt/venv/bin/vllm", "serve", "bartdarebel/runes-1-30b"],
        )
        expected_flags = [
            "--served-model-name",
            "runes-1-30b",
            "--host",
            "0.0.0.0",
            "--port",
            "8000",
            "--quantization",
            "fp8",
            "--max-model-len",
            "8192",
            "--gpu-memory-utilization",
            "0.9",
        ]
        for index in range(0, len(expected_flags), 2):
            flag = expected_flags[index]
            value = expected_flags[index + 1]
            self.assertIn(flag, command)
            position = command.index(flag)
            self.assertEqual(command[position + 1], value)
        for boolean_flag in (
            "--language-model-only",
            "--enable-prefix-caching",
            "--enable-chunked-prefill",
        ):
            self.assertIn(boolean_flag, command)


class HfJobIsolationTests(unittest.TestCase):
    def test_scripts_have_only_stdlib_and_pinned_dependency_imports(self) -> None:
        for script_name in HF_JOB_SCRIPTS:
            source = (HF_JOBS_DIR / script_name).read_text(encoding="utf-8")
            tree = ast.parse(source, filename=script_name)
            roots: set[str] = set()
            for node in ast.walk(tree):
                if isinstance(node, ast.Import):
                    for alias in node.names:
                        roots.add(alias.name.split(".")[0])
                elif (
                    isinstance(node, ast.ImportFrom) and node.level == 0 and node.module
                ):
                    roots.add(node.module.split(".")[0])
            allowed = set(sys.stdlib_module_names) | ALLOWED_THIRD_PARTY_IMPORTS
            unexpected = sorted(roots - allowed)
            self.assertEqual(
                unexpected,
                [],
                msg=f"{script_name} imports non-self-contained modules: {unexpected}",
            )

    def write_missing_dependency_stubs(self, stubs_dir: Path) -> None:
        if real_torch is None:
            (stubs_dir / "torch.py").write_text(
                '__version__ = "stub"\n', encoding="utf-8"
            )
        if real_transformers is None:
            (stubs_dir / "transformers.py").write_text(
                "AutoModelForImageTextToText = object\n"
                "AutoTokenizer = object\n"
                "def get_cosine_schedule_with_warmup(*args, **kwargs):\n"
                "    return None\n",
                encoding="utf-8",
            )
        if real_peft is None:
            (stubs_dir / "peft.py").write_text(
                "__version__ = '0.0.0-stub'\n"
                "class LoraConfig:\n"
                "    def __init__(self, *args, **kwargs):\n"
                "        pass\n"
                "def get_peft_model(model, config):\n"
                "    return model\n"
                "class PeftModel:\n"
                "    pass\n"
                "class PeftMixedModel:\n"
                "    pass\n"
                "class PeftConfig:\n"
                "    pass\n",
                encoding="utf-8",
            )
        if real_huggingface_hub is None:
            hub_dir = stubs_dir / "huggingface_hub"
            hub_dir.mkdir(parents=True, exist_ok=True)
            (hub_dir / "__init__.py").write_text(
                "class HfApi:\n"
                "    pass\n"
                "def hf_hub_download(*args, **kwargs):\n"
                "    return None\n",
                encoding="utf-8",
            )
            (hub_dir / "errors.py").write_text(
                "class RepositoryNotFoundError(Exception):\n"
                "    pass\n"
                "class EntryNotFoundError(Exception):\n"
                "    pass\n",
                encoding="utf-8",
            )

    def test_scripts_run_help_from_isolated_directory(self) -> None:
        for script_name in HF_JOB_SCRIPTS:
            with tempfile.TemporaryDirectory() as tmp:
                tmp_path = Path(tmp)
                script_dir = tmp_path / "script"
                script_dir.mkdir()
                stubs_dir = tmp_path / "stubs"
                stubs_dir.mkdir()
                self.write_missing_dependency_stubs(stubs_dir)
                isolated_script = script_dir / script_name
                shutil.copy2(HF_JOBS_DIR / script_name, isolated_script)
                env = dict(os.environ)
                env["PYTHONPATH"] = str(stubs_dir)
                result = subprocess.run(
                    [sys.executable, str(isolated_script), "--help"],
                    cwd=script_dir,
                    env=env,
                    capture_output=True,
                    text=True,
                    timeout=60,
                    check=False,
                )
            self.assertEqual(
                result.returncode,
                0,
                msg=f"{script_name} failed standalone --help:\n{result.stderr}",
            )
            self.assertIn("usage:", result.stdout.lower())


if __name__ == "__main__":
    unittest.main(verbosity=2)
