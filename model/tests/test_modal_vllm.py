#!/usr/bin/env python3
"""Unit tests for the Modal vLLM and Whisper STT serving helpers."""

from __future__ import annotations

import importlib.util
import sys
import types
import unittest
from pathlib import Path
from typing import ClassVar
from unittest.mock import Mock, patch

import numpy as np

MODEL_ROOT = Path(__file__).resolve().parents[1]
SERVE_PATH = MODEL_ROOT / "serve" / "modal_vllm.py"


class FakeImage:
    def entrypoint(self, *args: object, **kwargs: object) -> FakeImage:
        return self

    def env(self, *args: object, **kwargs: object) -> FakeImage:
        return self

    def apt_install(self, *args: object, **kwargs: object) -> FakeImage:
        return self

    def uv_pip_install(self, *args: object, **kwargs: object) -> FakeImage:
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
    @classmethod
    def from_name(cls, name: str) -> FakeSecret:
        return cls()


def passthrough_decorator(*args: object, **kwargs: object) -> object:
    def decorate(func: object) -> object:
        return func

    return decorate


class FakeApp:
    def __init__(self, name: str) -> None:
        self.name = name

    def function(self, *args: object, **kwargs: object) -> object:
        return passthrough_decorator()


def load_serve_module():
    modal_stub = types.ModuleType("modal")
    modal_stub.App = FakeApp
    modal_stub.Image = types.SimpleNamespace(
        from_registry=lambda *args, **kwargs: FakeImage(),
        debian_slim=lambda *args, **kwargs: FakeImage(),
    )
    modal_stub.Volume = FakeVolume
    modal_stub.Secret = FakeSecret
    modal_stub.concurrent = passthrough_decorator
    modal_stub.web_server = passthrough_decorator
    modal_stub.asgi_app = passthrough_decorator

    spec = importlib.util.spec_from_file_location("modal_vllm_stt_test", SERVE_PATH)
    module = importlib.util.module_from_spec(spec)
    with patch.dict(sys.modules, {"modal": modal_stub}):
        spec.loader.exec_module(module)
    return module


serve_module = load_serve_module()


class AudioDecodeTests(unittest.TestCase):
    def test_decode_audio_to_pcm_uses_ffmpeg_16khz_mono_float32(self) -> None:
        samples = np.linspace(-0.5, 0.5, 16000, dtype=np.float32)
        completed = types.SimpleNamespace(
            returncode=0, stdout=samples.tobytes(), stderr=b""
        )
        seen = {}

        def fake_run(command, capture_output: bool, check: bool):
            input_path = command[command.index("-i") + 1]
            seen["command"] = command
            seen["path"] = input_path
            seen["exists_during_run"] = Path(input_path).is_file()
            seen["file_bytes"] = Path(input_path).read_bytes()
            return completed

        with patch.object(serve_module.subprocess, "run", fake_run):
            decoded = serve_module.decode_audio_to_pcm(b"fake-webm-audio")

        self.assertEqual(decoded.dtype, np.float32)
        self.assertEqual(decoded.size, 16000)
        self.assertTrue(seen["exists_during_run"])
        self.assertEqual(seen["file_bytes"], b"fake-webm-audio")
        self.assertFalse(Path(seen["path"]).exists())

        command = seen["command"]
        self.assertEqual(command[0], "ffmpeg")
        self.assertEqual(command[-1], "pipe:1")
        self.assertNotIn("pipe:0", command)
        self.assertEqual(command[command.index("-ar") + 1], "16000")
        self.assertEqual(command[command.index("-ac") + 1], "1")
        self.assertEqual(command[command.index("-f") + 1], "f32le")
        self.assertEqual(command[command.index("-acodec") + 1], "pcm_f32le")

    def test_decode_audio_rejects_empty_and_oversized_uploads(self) -> None:
        run_mock = Mock()
        with patch.object(serve_module.subprocess, "run", run_mock):
            with self.assertRaises(ValueError):
                serve_module.decode_audio_to_pcm(b"")
            with self.assertRaises(ValueError):
                serve_module.decode_audio_to_pcm(
                    b"x" * (serve_module.STT_MAX_AUDIO_BYTES + 1)
                )
        run_mock.assert_not_called()

    def test_decode_audio_rejects_long_audio(self) -> None:
        samples = np.zeros(61 * 16000, dtype=np.float32)
        completed = types.SimpleNamespace(
            returncode=0, stdout=samples.tobytes(), stderr=b""
        )
        with (
            patch.object(serve_module.subprocess, "run", Mock(return_value=completed)),
            self.assertRaisesRegex(ValueError, "60 seconds"),
        ):
            serve_module.decode_audio_to_pcm(b"fake-audio")

    def test_decode_audio_handles_ffmpeg_failure_and_empty_output(self) -> None:
        failed = types.SimpleNamespace(returncode=1, stdout=b"", stderr=b"invalid data")
        seen = {}

        def fake_run(command, capture_output: bool, check: bool):
            seen["path"] = command[command.index("-i") + 1]
            return failed

        with (
            patch.object(serve_module.subprocess, "run", fake_run),
            self.assertRaisesRegex(ValueError, "ffmpeg"),
        ):
            serve_module.decode_audio_to_pcm(b"bad-audio")
        self.assertFalse(Path(seen["path"]).exists())

        empty = types.SimpleNamespace(returncode=0, stdout=b"", stderr=b"")
        with (
            patch.object(serve_module.subprocess, "run", Mock(return_value=empty)),
            self.assertRaisesRegex(ValueError, "empty"),
        ):
            serve_module.decode_audio_to_pcm(b"empty-audio")


class SttProviderTests(unittest.TestCase):
    def test_select_stt_provider_prefers_cuda(self) -> None:
        cuda_stub = types.SimpleNamespace(
            get_available_providers=lambda: [
                "CUDAExecutionProvider",
                "CPUExecutionProvider",
            ]
        )
        with patch.dict(sys.modules, {"onnxruntime": cuda_stub}):
            self.assertEqual(
                serve_module.select_stt_provider(), "CUDAExecutionProvider"
            )

    def test_select_stt_provider_falls_back_to_cpu(self) -> None:
        cpu_stub = types.SimpleNamespace(
            get_available_providers=lambda: ["CPUExecutionProvider"]
        )
        with patch.dict(sys.modules, {"onnxruntime": cpu_stub}):
            self.assertEqual(serve_module.select_stt_provider(), "CPUExecutionProvider")

    def test_load_stt_pipeline_falls_back_to_cpu_when_cuda_init_fails(self) -> None:
        class FakeModel:
            def __init__(self, provider: str) -> None:
                self.provider = provider

        class FakeOrtModel:
            subfolders: ClassVar[list[str]] = []

            @classmethod
            def from_pretrained(
                cls, repo: str, subfolder: str, provider: str
            ) -> FakeModel:
                cls.subfolders.append(subfolder)
                if provider == "CUDAExecutionProvider":
                    raise RuntimeError("CUDA provider unavailable")
                return FakeModel(provider)

        class FakeProcessor:
            @classmethod
            def from_pretrained(cls, repo: str) -> FakeProcessor:
                return cls()

        optimum_stub = types.ModuleType("optimum")
        optimum_onnx_stub = types.ModuleType("optimum.onnxruntime")
        optimum_onnx_stub.ORTModelForSpeechSeq2Seq = FakeOrtModel
        optimum_stub.onnxruntime = optimum_onnx_stub
        transformers_stub = types.ModuleType("transformers")
        transformers_stub.AutoProcessor = FakeProcessor

        download_mock = Mock(return_value="/cache/snapshot")
        commit_mock = Mock()
        serve_module._STT_STATE.clear()
        try:
            with (
                patch.dict(
                    sys.modules,
                    {
                        "optimum": optimum_stub,
                        "optimum.onnxruntime": optimum_onnx_stub,
                        "transformers": transformers_stub,
                    },
                ),
                patch.object(
                    serve_module, "select_stt_provider", lambda: "CUDAExecutionProvider"
                ),
                patch.object(serve_module, "download_stt_snapshot", download_mock),
                patch.object(serve_module.hf_cache, "commit", commit_mock),
            ):
                model, processor, provider = serve_module.load_stt_pipeline()
            self.assertEqual(provider, "CPUExecutionProvider")
            self.assertEqual(model.provider, "CPUExecutionProvider")
            self.assertIsInstance(processor, FakeProcessor)
            self.assertEqual(FakeOrtModel.subfolders, ["onnx", "onnx"])
            download_mock.assert_called_once_with()
            commit_mock.assert_called_once_with()
        finally:
            serve_module._STT_STATE.clear()

    def test_download_stt_snapshot_uses_exact_allow_patterns(self) -> None:
        snapshot_mock = Mock(return_value="/cache/stt-snapshot")
        huggingface_stub = types.SimpleNamespace(snapshot_download=snapshot_mock)
        commit_mock = Mock()
        with (
            patch.dict(sys.modules, {"huggingface_hub": huggingface_stub}),
            patch.object(serve_module.hf_cache, "commit", commit_mock),
        ):
            snapshot_path = serve_module.download_stt_snapshot()

        self.assertEqual(snapshot_path, "/cache/stt-snapshot")
        snapshot_mock.assert_called_once_with(
            "onnx-community/whisper-large-v3-turbo",
            allow_patterns=serve_module.STT_ALLOW_PATTERNS,
        )
        patterns = serve_module.STT_ALLOW_PATTERNS
        self.assertIn("onnx/encoder_model.onnx", patterns)
        self.assertIn("onnx/encoder_model.onnx_data", patterns)
        self.assertIn("onnx/decoder_model_merged.onnx", patterns)
        self.assertIn("*.json", patterns)
        self.assertIn("*.txt", patterns)
        for pattern in patterns:
            self.assertNotIn("*", pattern.replace("*.json", "").replace("*.txt", ""))
        commit_mock.assert_called_once_with()


class TranscribeTests(unittest.TestCase):
    def test_transcribe_pcm_forces_english_transcribe(self) -> None:
        class FakeInputs:
            input_features = "input-features"

        class FakeProcessor:
            def __init__(self) -> None:
                self.decode_kwargs = None

            def __call__(
                self, samples, sampling_rate: int, return_tensors: str
            ) -> FakeInputs:
                self.sampling_rate = sampling_rate
                self.return_tensors = return_tensors
                return FakeInputs()

            def batch_decode(self, generated, skip_special_tokens: bool):
                self.decode_kwargs = {"skip_special_tokens": skip_special_tokens}
                return ["  hello from runes  "]

        class FakeModel:
            def __init__(self) -> None:
                self.generate_kwargs = None

            def generate(self, input_features, language: str, task: str):
                self.generate_kwargs = {
                    "input_features": input_features,
                    "language": language,
                    "task": task,
                }
                return [[1, 2, 3]]

        processor = FakeProcessor()
        model = FakeModel()
        serve_module._STT_STATE.clear()
        serve_module._STT_STATE.update(
            {"model": model, "processor": processor, "provider": "CPUExecutionProvider"}
        )
        try:
            text = serve_module.transcribe_pcm(np.zeros(16000, dtype=np.float32))
        finally:
            serve_module._STT_STATE.clear()

        self.assertEqual(text, "hello from runes")
        self.assertEqual(processor.sampling_rate, 16000)
        self.assertEqual(processor.return_tensors, "pt")
        self.assertEqual(processor.decode_kwargs, {"skip_special_tokens": True})
        self.assertEqual(model.generate_kwargs["input_features"], "input-features")
        self.assertEqual(model.generate_kwargs["language"], "en")
        self.assertEqual(model.generate_kwargs["task"], "transcribe")


class SttConfigTests(unittest.TestCase):
    def test_stt_constants(self) -> None:
        self.assertEqual(
            serve_module.STT_MODEL_REPO, "onnx-community/whisper-large-v3-turbo"
        )
        self.assertEqual(serve_module.STT_SAMPLE_RATE, 16000)
        self.assertEqual(serve_module.STT_MAX_AUDIO_BYTES, 10 * 1024 * 1024)
        self.assertEqual(serve_module.STT_MAX_AUDIO_SECONDS, 60.0)
        self.assertEqual(serve_module.STT_GPU_TYPE, "L4")
        self.assertTrue(callable(serve_module.stt))
        self.assertTrue(callable(serve_module.download_stt_weights))
        self.assertTrue(callable(serve_module.create_stt_app))
        source = SERVE_PATH.read_text(encoding="utf-8")
        self.assertIn("transformers>=4.46,<5.0", source)
        self.assertIn(
            "from optimum.onnxruntime import ORTModelForSpeechSeq2Seq", source
        )
        self.assertIn("import onnxruntime", source)


if __name__ == "__main__":
    unittest.main(verbosity=2)
