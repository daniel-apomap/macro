"""Transcribe closed, authorized microphone files after a private call ends."""

import asyncio
import json
import logging
import math
import os
import shutil
import time
import uuid
import wave
from datetime import datetime, timedelta
from pathlib import Path

import httpx

MODEL = "voxtral-small-transcribe-3-0"
SPOOL = Path(os.environ.get("CALL_AUDIO_SPOOL", "/tmp/call-audio"))
SAMPLE_RATE = 16000
MAX_SECONDS = 8 * 60
logger = logging.getLogger("call-files")


def language() -> str | None:
    """Unconfigured installations keep multilingual automatic detection."""
    value = os.environ.get("CALL_TRANSCRIPTION_LANGUAGE", "auto").strip().lower()
    if value == "auto":
        return None
    if len(value) != 2 or not value.isascii() or not value.isalpha():
        raise ValueError("CALL_TRANSCRIPTION_LANGUAGE must be auto or a two-letter language code")
    return value


def check_environment(*, capture: bool = False) -> None:
    keys = ("LIVEKIT_URL", "LIVEKIT_API_KEY", "LIVEKIT_API_SECRET") if capture else ("MISTRAL_API_KEY",)
    for key in (*keys, "MACRO_API_URL", "INTERNAL_CALL_SECRET"):
        if not os.environ.get(key, "").strip():
            raise ValueError(f"{key} is required for Mistral call transcription")
    language()


async def status(client: httpx.AsyncClient, room: str, payload: str | dict) -> int:
    response = await client.post(
        f"{os.environ['MACRO_API_URL']}/call/{room}/transcript/status",
        headers={"x-macro-internal-call": os.environ["INTERNAL_CALL_SECRET"]},
        json=payload,
        timeout=15,
    )
    return response.status_code


async def transcribe(client: httpx.AsyncClient, path: Path) -> list[dict]:
    # One speaker per file. Never include a participant's identity, a private
    # object URL or a room identifier in the provider request.
    meta = json.loads(path.with_suffix(".json").read_text())
    start = datetime.fromisoformat(meta["start"])
    with wave.open(str(path), "rb") as wav:
        duration = wav.getnframes() / wav.getframerate()
    options = {"model": MODEL, "timestamp_granularities": "segment"}
    if code := language():
        options["language"] = code
    with path.open("rb") as audio:
        response = await client.post(
            "https://api.mistral.ai/v1/audio/transcriptions",
            headers={"Authorization": "Bearer " + os.environ["MISTRAL_API_KEY"]},
            files={"file": ("speech.wav", audio, "audio/wav")},
            data=options,
            timeout=180,
        )
    response.raise_for_status()
    result = response.json()
    if not isinstance(result.get("segments"), list) or (
        result.get("text", "").strip() and not result["segments"]
    ):
        raise ValueError("Missing segment timestamps")
    segments = []
    for item in result["segments"]:
        text = item["text"].strip()
        if not text:
            continue
        begin, end = float(item["start"]), float(item["end"])
        if not (math.isfinite(end) and 0 <= begin <= end):
            raise ValueError("Invalid segment timestamps")
        if begin >= duration:
            continue
        segments.append({
            "speakerId": meta["speaker"],
            "content": text,
            "startedAt": (start + timedelta(seconds=begin)).isoformat(timespec="microseconds"),
            "endedAt": (start + timedelta(seconds=min(duration, end))).isoformat(timespec="microseconds"),
        })
    return segments


async def finish_room(client: httpx.AsyncClient, directory: Path) -> bool:
    """True means discard the private files, including on deletion/expiry."""
    room = str(uuid.UUID(directory.name))
    code = await status(client, room, "check_archive")
    if code == 410:
        return True
    if code == 409:  # stopped recording, but the call is still open
        return False
    if code != 204:
        raise ValueError("Archive check unavailable")
    segments = []
    for path in sorted(directory.glob("*/*.wav")):
        cache = path.with_suffix(".segments")
        if not cache.exists():
            lines = await transcribe(client, path)
            pending = cache.with_suffix(".tmp")
            pending.write_text(json.dumps(lines))
            pending.replace(cache)
        segments.extend(json.loads(cache.read_text()))
    if segments:
        segments.sort(key=lambda line: line["startedAt"])
        code = await status(client, room, {"complete": segments})
        if code not in (204, 410):
            raise ValueError("Transcript delivery failed")
    logger.info("Finished post-call transcription: %d segments", len(segments))
    return True


async def process_files() -> None:
    check_environment()
    SPOOL.mkdir(mode=0o700, exist_ok=True)
    retries = {}
    async with httpx.AsyncClient() as client:
        while True:
            for directory in SPOOL.iterdir():
                if not directory.is_dir():
                    continue
                try:
                    # The recording job closes its files before removing its
                    # marker. A stopped and resumed call has multiple jobs.
                    age = time.time() - directory.stat().st_mtime
                    if age > 24 * 3600:
                        shutil.rmtree(directory)
                        retries.pop(directory, None)
                        continue
                    if age < 3 or any(directory.glob("*/capturing")):
                        continue
                    count, next_try = retries.get(directory, (0, 0))
                    if time.monotonic() < next_try:
                        continue
                    if await finish_room(client, directory):
                        shutil.rmtree(directory)
                        retries.pop(directory, None)
                    else:
                        retries[directory] = (0, time.monotonic() + 10)
                except (httpx.HTTPError, OSError, ValueError, KeyError, TypeError,
                        AttributeError, wave.Error, EOFError) as exc:
                    count = retries.get(directory, (0, 0))[0] + 1
                    logger.warning("Post-call attempt %d failed (%s)", count, type(exc).__name__)
                    if count >= 5:
                        shutil.rmtree(directory, ignore_errors=True)
                        retries.pop(directory, None)
                    else:
                        retries[directory] = (count, time.monotonic() + 5 * 2**count)
            await asyncio.sleep(2)


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO)
    logging.getLogger("httpx").setLevel(logging.WARNING)
    asyncio.run(process_files())
