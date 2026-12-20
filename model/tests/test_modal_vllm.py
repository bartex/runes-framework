#!/usr/bin/env python3
"""Unit tests for the Modal vLLM and Whisper STT serving helpers."""

from __future__ import annotations

import importlib.util
import sys
import types
import unittest
from pathlib import Path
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


class SttPipelineTests(unittest.TestCase):
    def test_load_stt_pipeline_uses_cuda_float16_and_commits(self) -> None:
        init_calls = []

        class FakeWhisperModel:
            def __init__(
                self, repo: str, device: str, compute_type: str, download_root: str
            ):
                init_calls.append(
                    {
                        "repo": repo,
                        "device": device,
                        "compute_type": compute_type,
                        "download_root": download_root,
                    }
                )
                self.device = device

        faster_whisper_stub = types.ModuleType("faster_whisper")
        faster_whisper_stub.WhisperModel = FakeWhisperModel
        commit_mock = Mock()
        serve_module._STT_STATE.clear()
        try:
            with (
                patch.dict(sys.modules, {"faster_whisper": faster_whisper_stub}),
                patch.object(serve_module.hf_cache, "commit", commit_mock),
            ):
                model = serve_module.load_stt_pipeline()
            self.assertEqual(model.device, "cuda")
            self.assertEqual(
                init_calls,
                [
                    {
                        "repo": "Systran/faster-whisper-small.en",
                        "device": "cuda",
                        "compute_type": "float16",
                        "download_root": "/root/.cache/huggingface",
                    }
                ],
            )
            commit_mock.assert_called_once_with()
        finally:
            serve_module._STT_STATE.clear()

    def test_load_stt_pipeline_falls_back_to_cpu_int8_when_cuda_init_fails(
        self,
    ) -> None:
        init_calls = []

        class FakeWhisperModel:
            def __init__(
                self, repo: str, device: str, compute_type: str, download_root: str
            ):
                init_calls.append((device, compute_type))
                if device == "cuda":
                    raise RuntimeError("CUDA unavailable")
                self.device = device

        faster_whisper_stub = types.ModuleType("faster_whisper")
        faster_whisper_stub.WhisperModel = FakeWhisperModel
        commit_mock = Mock()
        serve_module._STT_STATE.clear()
        try:
            with (
                patch.dict(sys.modules, {"faster_whisper": faster_whisper_stub}),
                patch.object(serve_module.hf_cache, "commit", commit_mock),
            ):
                model = serve_module.load_stt_pipeline()
            self.assertEqual(model.device, "cpu")
            self.assertEqual(init_calls, [("cuda", "float16"), ("cpu", "int8")])
            commit_mock.assert_called_once_with()
        finally:
            serve_module._STT_STATE.clear()


class TranscribeTests(unittest.TestCase):
    def test_transcribe_pcm_forces_english_transcribe(self) -> None:
        class FakeSegment:
            def __init__(self, text: str) -> None:
                self.text = text

        class FakeModel:
            def __init__(self) -> None:
                self.transcribe_args = None
                self.transcribe_kwargs = None

            def transcribe(self, audio, **kwargs):
                self.transcribe_args = audio
                self.transcribe_kwargs = kwargs
                return iter(
                    [
                        FakeSegment("  hello from runes "),
                        FakeSegment("  "),
                        FakeSegment(" second part  "),
                    ]
                ), types.SimpleNamespace(language="en")

        model = FakeModel()
        samples = np.zeros(16000, dtype=np.float32)
        serve_module._STT_STATE.clear()
        serve_module._STT_STATE.update({"model": model})
        try:
            text = serve_module.transcribe_pcm(samples)
        finally:
            serve_module._STT_STATE.clear()

        self.assertEqual(text, "hello from runes second part")
        self.assertIs(model.transcribe_args, samples)
        self.assertEqual(
            model.transcribe_kwargs,
            {
                "language": "en",
                "task": "transcribe",
                "beam_size": 1,
                "vad_filter": False,
                "condition_on_previous_text": False,
            },
        )


class SttEndpointTests(unittest.TestCase):
    def test_transcription_endpoint_accepts_multipart_upload(self) -> None:
        try:
            from fastapi.testclient import TestClient
        except ImportError:
            self.skipTest("fastapi is not installed")

        samples = np.zeros(16000, dtype=np.float32)
        decode_mock = Mock(return_value=samples)
        transcribe_mock = Mock(return_value="open the alarms panel")
        app = serve_module.create_stt_app()

        with (
            patch.object(serve_module, "decode_audio_to_pcm", decode_mock),
            patch.object(serve_module, "transcribe_pcm", transcribe_mock),
        ):
            client = TestClient(app)
            response = client.post(
                "/v1/audio/transcriptions",
                files={"file": ("command.wav", b"fake-wav-bytes", "audio/wav")},
                data={"model": "Systran/faster-whisper-small.en", "language": "pl"},
            )
            missing_file = client.post(
                "/v1/audio/transcriptions",
                data={"model": "Systran/faster-whisper-small.en"},
            )
            health = client.get("/health")
            models = client.get("/v1/models")

        self.assertEqual(response.status_code, 200)
        payload = response.json()
        self.assertEqual(payload["text"], "open the alarms panel")
        self.assertEqual(payload["language"], "en")
        self.assertEqual(payload["model"], "Systran/faster-whisper-small.en")
        self.assertIsInstance(payload["latency_ms"], float)
        decode_mock.assert_called_once_with(b"fake-wav-bytes")
        transcribe_mock.assert_called_once_with(samples)
        self.assertEqual(missing_file.status_code, 400)
        self.assertEqual(health.status_code, 200)
        self.assertEqual(models.status_code, 200)


class SttConfigTests(unittest.TestCase):
    def test_stt_constants(self) -> None:
        self.assertEqual(serve_module.STT_MODEL_REPO, "Systran/faster-whisper-small.en")
        self.assertEqual(serve_module.STT_SAMPLE_RATE, 16000)
        self.assertEqual(serve_module.STT_MAX_AUDIO_BYTES, 10 * 1024 * 1024)
        self.assertEqual(serve_module.STT_MAX_AUDIO_SECONDS, 60.0)
        self.assertEqual(serve_module.STT_GPU_TYPE, "L4")
        self.assertTrue(callable(serve_module.stt))
        self.assertTrue(callable(serve_module.download_stt_weights))
        self.assertTrue(callable(serve_module.create_stt_app))
        source = SERVE_PATH.read_text(encoding="utf-8")
        self.assertIn("faster-whisper", source)
        self.assertIn("from faster_whisper import WhisperModel", source)
        self.assertIn("import ctranslate2", source)
        self.assertNotIn("transformers", source)
        self.assertNotIn("optimum", source)


if __name__ == "__main__":
    unittest.main(verbosity=2)
