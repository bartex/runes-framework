#!/usr/bin/env python3
"""Local no-GPU tests for the HF Jobs training, eval and launcher scripts."""

from __future__ import annotations

import importlib.machinery
import json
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
    torch_stub.utils = utils_stub
    utils_stub.data = data_stub

try:
    import huggingface_hub as real_huggingface_hub
except ImportError:
    real_huggingface_hub = None
    hub_stub = install_stub(
        "huggingface_hub",
        {"HfApi": object, "hf_hub_download": lambda *args, **kwargs: None},
    )
    errors_stub = install_stub(
        "huggingface_hub.errors", {"RepositoryNotFoundError": Exception}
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
import score_bench_hf
import train_sft_hf

HAS_SCHEDULER = (
    real_torch is not None
    and real_transformers is not None
    and hasattr(real_transformers, "get_cosine_schedule_with_warmup")
)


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


if __name__ == "__main__":
    unittest.main(verbosity=2)
