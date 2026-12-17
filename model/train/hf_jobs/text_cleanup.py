#!/usr/bin/env python3
"""Shared deterministic cleanup for Muse Glimmer ATEM assistant outputs."""

from __future__ import annotations

import re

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
