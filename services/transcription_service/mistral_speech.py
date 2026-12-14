"""Direct Voxtral speech recognition for a self-hosted LiveKit worker."""

import os

from livekit.plugins import mistralai, silero

MODEL = "voxtral-mini-transcribe-realtime-3-0"


def language() -> str | None:
    """Unconfigured installations keep multilingual automatic detection."""
    value = os.environ.get("CALL_TRANSCRIPTION_LANGUAGE", "auto").strip().lower()
    if value == "auto":
        return None
    if len(value) != 2 or not value.isascii() or not value.isalpha():
        raise ValueError("CALL_TRANSCRIPTION_LANGUAGE must be auto or a two-letter language code")
    return value


def check_environment() -> None:
    for key in (
        "MISTRAL_API_KEY",
        "LIVEKIT_URL",
        "LIVEKIT_API_KEY",
        "LIVEKIT_API_SECRET",
        "MACRO_API_URL",
        "INTERNAL_CALL_SECRET",
    ):
        if not os.environ.get(key, "").strip():
            raise ValueError(f"{key} is required for Mistral call transcription")
    language()


def create_stt(vad: silero.VAD) -> mistralai.STT:
    # Keep one local turn detector. Send the language before the first
    # frame; Voxtral locks its session settings when audio starts.
    options = {"model": MODEL, "vad": vad, "target_streaming_delay_ms": 800}
    if code := language():
        options["language"] = code
    return mistralai.STT(**options)
