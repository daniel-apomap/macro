"""Direct Voxtral speech recognition for a self-hosted LiveKit worker."""

import os

from livekit.plugins import mistralai, silero

MODEL = "voxtral-mini-transcribe-realtime-2602"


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


def create_stt(vad: silero.VAD) -> mistralai.STT:
    # This Voxtral model needs local endpointing. Pass the warmed VAD to
    # its stream, not to AgentSession as a second turn detector.
    return mistralai.STT(model=MODEL, vad=vad)
