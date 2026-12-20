from __future__ import annotations

import shutil
import subprocess
import tempfile
import time
from pathlib import Path
from typing import TYPE_CHECKING, Annotated

import modal

if TYPE_CHECKING:
    import numpy as np

APP_NAME = "runes-1-vllm"
MODEL_REPO = "bartdarebel/runes-1-30b"
SERVED_MODEL_NAME = "runes-1-30b"
VLLM_IMAGE = "vllm/vllm-openai:v0.35.0"
VLLM_BINARIES = ("/opt/venv/bin/vllm", "/usr/local/bin/vllm")
GPU_TYPE = "H200"
MIN_CONTAINERS = 0
MAX_CONTAINERS = 2
SCALEDOWN_WINDOW = 600
MAX_INPUTS = 16
PORT = 8000
STARTUP_TIMEOUT = 900
MAX_MODEL_LEN = 8192
GPU_MEMORY_UTILIZATION = 0.90
HF_CACHE_VOLUME = "runes-hf-cache"
HF_CACHE_MOUNT = "/root/.cache/huggingface"
VLLM_CACHE_VOLUME = "runes-vllm-cache"
VLLM_CACHE_MOUNT = "/root/.cache/vllm"
HF_SECRET_NAME = "runes-hf-secret"
DOWNLOAD_TIMEOUT = 1800

IMAGE = (
    modal.Image.from_registry(VLLM_IMAGE, add_python="3.12")
    .entrypoint([])
    .env(
        {
            "HF_HOME": HF_CACHE_MOUNT,
            "HF_XET_HIGH_PERFORMANCE": "1",
            "VLLM_CACHE_ROOT": VLLM_CACHE_MOUNT,
            "TRITON_CACHE_DIR": f"{VLLM_CACHE_MOUNT}/triton",
            "VLLM_NO_USAGE_STATS": "1",
            "DO_NOT_TRACK": "1",
            "TOKENIZERS_PARALLELISM": "false",
            "PYTHONUNBUFFERED": "1",
        }
    )
)

DOWNLOAD_IMAGE = (
    modal.Image.debian_slim(python_version="3.12")
    .uv_pip_install("huggingface_hub>=1.33.0")
    .env(
        {
            "HF_HOME": HF_CACHE_MOUNT,
            "HF_XET_HIGH_PERFORMANCE": "1",
            "PYTHONUNBUFFERED": "1",
        }
    )
)

app = modal.App(APP_NAME)
hf_cache = modal.Volume.from_name(HF_CACHE_VOLUME, create_if_missing=True)
vllm_cache = modal.Volume.from_name(VLLM_CACHE_VOLUME, create_if_missing=True)
hf_secret = modal.Secret.from_name(HF_SECRET_NAME)
VOLUMES = {
    HF_CACHE_MOUNT: hf_cache,
    VLLM_CACHE_MOUNT: vllm_cache,
}


def resolve_vllm_binary() -> str:
    for candidate in VLLM_BINARIES:
        if Path(candidate).is_file():
            return candidate
    found = shutil.which("vllm")
    if found:
        return found
    raise FileNotFoundError("vllm binary not found")


def build_serve_command(vllm_binary: str = "vllm") -> list[str]:
    return [
        vllm_binary,
        "serve",
        MODEL_REPO,
        "--served-model-name",
        SERVED_MODEL_NAME,
        "--host",
        "0.0.0.0",
        "--port",
        str(PORT),
        "--quantization",
        "fp8",
        "--language-model-only",
        "--enable-prefix-caching",
        "--enable-chunked-prefill",
        "--max-model-len",
        str(MAX_MODEL_LEN),
        "--gpu-memory-utilization",
        str(GPU_MEMORY_UTILIZATION),
    ]


@app.function(
    image=DOWNLOAD_IMAGE,
    volumes=VOLUMES,
    secrets=[hf_secret],
    timeout=DOWNLOAD_TIMEOUT,
    cpu=4,
    memory=8192,
)
def download_weights() -> str:
    from huggingface_hub import snapshot_download

    snapshot_path = snapshot_download(MODEL_REPO)
    hf_cache.commit()
    return snapshot_path


@app.function(
    image=IMAGE,
    gpu=GPU_TYPE,
    volumes=VOLUMES,
    secrets=[hf_secret],
    min_containers=MIN_CONTAINERS,
    max_containers=MAX_CONTAINERS,
    scaledown_window=SCALEDOWN_WINDOW,
    timeout=DOWNLOAD_TIMEOUT,
)
@modal.concurrent(max_inputs=MAX_INPUTS)
@modal.web_server(port=PORT, startup_timeout=STARTUP_TIMEOUT)
def serve() -> None:
    command = build_serve_command(resolve_vllm_binary())
    subprocess.Popen(command)


STT_MODEL_REPO = "onnx-community/whisper-large-v3-turbo"
STT_CUDA_IMAGE = "nvidia/cuda:12.8.1-cudnn-runtime-ubuntu24.04"
STT_GPU_TYPE = "L4"
STT_SAMPLE_RATE = 16000
STT_MAX_AUDIO_BYTES = 10 * 1024 * 1024
STT_MAX_AUDIO_SECONDS = 60.0
STT_ALLOW_PATTERNS = [
    "*.json",
    "*.txt",
    "onnx/encoder_model.onnx",
    "onnx/encoder_model.onnx_data",
    "onnx/decoder_model_merged.onnx",
]

STT_IMAGE = (
    modal.Image.from_registry(STT_CUDA_IMAGE, add_python="3.12")
    .apt_install("ffmpeg")
    .uv_pip_install(
        "onnxruntime-gpu",
        "optimum[onnxruntime-gpu]",
        "transformers>=4.46,<5.0",
        "torch",
        "huggingface_hub>=1.33.0",
        "fastapi",
        "python-multipart",
        "numpy",
    )
    .run_commands(
        'python -c "from optimum.onnxruntime import ORTModelForSpeechSeq2Seq; '
        "from transformers import AutoProcessor; import onnxruntime; "
        'print(onnxruntime.__version__)"'
    )
    .env(
        {
            "HF_HOME": HF_CACHE_MOUNT,
            "HF_XET_HIGH_PERFORMANCE": "1",
            "PYTHONUNBUFFERED": "1",
        }
    )
)

_STT_STATE: dict[str, object] = {}


def download_stt_snapshot() -> str:
    from huggingface_hub import snapshot_download

    snapshot_path = snapshot_download(STT_MODEL_REPO, allow_patterns=STT_ALLOW_PATTERNS)
    hf_cache.commit()
    return snapshot_path


def decode_audio_to_pcm(audio_bytes: bytes) -> np.ndarray:
    import numpy as np

    if not audio_bytes:
        raise ValueError("empty audio upload")
    if len(audio_bytes) > STT_MAX_AUDIO_BYTES:
        raise ValueError("audio upload exceeds 10 MB")

    temp_path = None
    try:
        with tempfile.NamedTemporaryFile(suffix=".audio", delete=False) as handle:
            handle.write(audio_bytes)
            temp_path = handle.name

        command = [
            "ffmpeg",
            "-hide_banner",
            "-loglevel",
            "error",
            "-i",
            temp_path,
            "-f",
            "f32le",
            "-acodec",
            "pcm_f32le",
            "-ar",
            str(STT_SAMPLE_RATE),
            "-ac",
            "1",
            "pipe:1",
        ]
        result = subprocess.run(command, capture_output=True, check=False)
        if result.returncode != 0:
            detail = result.stderr.decode("utf-8", errors="replace")[:400]
            raise ValueError(f"ffmpeg failed to decode audio: {detail}")

        samples = np.frombuffer(result.stdout, dtype=np.float32)
        if samples.size == 0:
            raise ValueError("decoded audio is empty")
        duration_seconds = samples.size / STT_SAMPLE_RATE
        if duration_seconds > STT_MAX_AUDIO_SECONDS:
            raise ValueError("audio exceeds 60 seconds")
        return samples
    finally:
        if temp_path is not None:
            Path(temp_path).unlink(missing_ok=True)


def select_stt_provider() -> str:
    import onnxruntime as ort

    providers = ort.get_available_providers()
    if "CUDAExecutionProvider" in providers:
        return "CUDAExecutionProvider"
    return "CPUExecutionProvider"


def load_stt_pipeline() -> tuple[object, object, str]:
    if "model" in _STT_STATE:
        return _STT_STATE["model"], _STT_STATE["processor"], _STT_STATE["provider"]

    from optimum.onnxruntime import ORTModelForSpeechSeq2Seq
    from transformers import AutoProcessor

    download_stt_snapshot()
    provider = select_stt_provider()
    processor = AutoProcessor.from_pretrained(STT_MODEL_REPO)
    try:
        model = ORTModelForSpeechSeq2Seq.from_pretrained(
            STT_MODEL_REPO, subfolder="onnx", provider=provider
        )
    except Exception:
        if provider == "CPUExecutionProvider":
            raise
        provider = "CPUExecutionProvider"
        model = ORTModelForSpeechSeq2Seq.from_pretrained(
            STT_MODEL_REPO, subfolder="onnx", provider=provider
        )
    hf_cache.commit()

    _STT_STATE["model"] = model
    _STT_STATE["processor"] = processor
    _STT_STATE["provider"] = provider
    return model, processor, provider


def transcribe_pcm(samples: np.ndarray) -> str:
    model, processor, _provider = load_stt_pipeline()
    inputs = processor(samples, sampling_rate=STT_SAMPLE_RATE, return_tensors="pt")
    generated = model.generate(inputs.input_features, language="en", task="transcribe")
    text = processor.batch_decode(generated, skip_special_tokens=True)[0]
    return text.strip()


def create_stt_app():
    from fastapi import FastAPI, File, Form, UploadFile
    from fastapi.responses import JSONResponse

    api = FastAPI(title="runes-1-stt")

    @api.get("/health")
    def health() -> dict[str, str]:
        return {"status": "ok", "model": STT_MODEL_REPO}

    @api.get("/v1/models")
    def models() -> dict[str, object]:
        return {
            "object": "list",
            "data": [{"id": STT_MODEL_REPO, "object": "model", "owned_by": "runes"}],
        }

    @api.post("/v1/audio/transcriptions")
    async def transcribe(
        file: Annotated[UploadFile, File(...)],
        model: Annotated[str, Form()] = "",
        language: Annotated[str, Form()] = "",
    ):
        started = time.perf_counter()
        audio_bytes = await file.read(STT_MAX_AUDIO_BYTES + 1)
        if len(audio_bytes) > STT_MAX_AUDIO_BYTES:
            return JSONResponse(
                status_code=413,
                content={
                    "error": {
                        "message": "audio upload exceeds 10 MB",
                        "type": "invalid_request_error",
                    }
                },
            )

        try:
            samples = decode_audio_to_pcm(audio_bytes)
        except ValueError as exc:
            return JSONResponse(
                status_code=400,
                content={
                    "error": {"message": str(exc), "type": "invalid_request_error"}
                },
            )

        text = transcribe_pcm(samples)
        latency_ms = round((time.perf_counter() - started) * 1000.0, 1)
        return {
            "text": text,
            "language": "en",
            "model": STT_MODEL_REPO,
            "latency_ms": latency_ms,
        }

    return api


@app.function(
    image=STT_IMAGE,
    gpu=STT_GPU_TYPE,
    volumes={HF_CACHE_MOUNT: hf_cache},
    min_containers=MIN_CONTAINERS,
    max_containers=MAX_CONTAINERS,
    scaledown_window=SCALEDOWN_WINDOW,
    timeout=DOWNLOAD_TIMEOUT,
    startup_timeout=STARTUP_TIMEOUT,
)
@modal.asgi_app()
def stt():
    load_stt_pipeline()
    return create_stt_app()


@app.function(
    image=DOWNLOAD_IMAGE,
    volumes=VOLUMES,
    timeout=DOWNLOAD_TIMEOUT,
    cpu=4,
    memory=8192,
)
def download_stt_weights() -> str:
    return download_stt_snapshot()
