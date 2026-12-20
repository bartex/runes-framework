from __future__ import annotations

import subprocess

import modal

APP_NAME = "runes-1-vllm"
MODEL_REPO = "bartdarebel/runes-1-30b"
SERVED_MODEL_NAME = "runes-1-30b"
VLLM_IMAGE = "vllm/vllm-openai:v0.35.0"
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
    modal.Image.from_registry(VLLM_IMAGE)
    .entrypoint([])
    .pip_install("hf-transfer")
    .env(
        {
            "HF_HOME": HF_CACHE_MOUNT,
            "HF_HUB_ENABLE_HF_TRANSFER": "1",
            "VLLM_CACHE_ROOT": VLLM_CACHE_MOUNT,
            "TRITON_CACHE_DIR": f"{VLLM_CACHE_MOUNT}/triton",
            "VLLM_NO_USAGE_STATS": "1",
            "DO_NOT_TRACK": "1",
            "TOKENIZERS_PARALLELISM": "false",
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


def build_serve_command() -> list[str]:
    return [
        "vllm",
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


def download_model() -> str:
    from huggingface_hub import snapshot_download

    snapshot_path = snapshot_download(MODEL_REPO)
    hf_cache.commit()
    return snapshot_path


@app.function(
    image=IMAGE,
    volumes=VOLUMES,
    secrets=[hf_secret],
    timeout=DOWNLOAD_TIMEOUT,
    cpu=4,
    memory=8192,
)
def download_weights() -> str:
    return download_model()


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
    download_model()
    command = build_serve_command()
    subprocess.Popen(command)
