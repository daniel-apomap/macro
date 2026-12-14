"""Capture microphone audio locally. This process has no speech provider key."""

import asyncio
import json
import logging
import os
import uuid
import wave
from datetime import datetime, timedelta, timezone
from pathlib import Path

import httpx
from livekit import rtc
from livekit.agents import AutoSubscribe, JobContext

from mistral_speech import MAX_SECONDS, SAMPLE_RATE, SPOOL, status

logger = logging.getLogger("call-microphones")


class Microphone:
    """Keep distinct clocks for different microphones and gaps such as mute."""

    def __init__(self, path: Path, speaker: str):
        self.path = path
        self.speaker = speaker
        self.output = None
        self.start = None
        self.samples = 0

    def write(self, data: bytes, now: datetime):
        duration = self.samples / SAMPLE_RATE
        # LiveKit may stop delivering frames during mute. Do not shift later
        # words earlier on the recording timeline or bill for the missing gap.
        if self.output and (now - self.start).total_seconds() > duration + 0.5:
            self.close()
        if self.output and duration + len(data) / (2 * SAMPLE_RATE) > MAX_SECONDS:
            self.close()
        if not self.output:
            self.start = now - timedelta(seconds=len(data) / (2 * SAMPLE_RATE))
            self.samples = 0
            clip = self.path / f"{uuid.uuid4()}.wav"
            clip.with_suffix(".json").write_text(json.dumps({
                "speaker": self.speaker,
                "start": self.start.isoformat(),
            }))
            self.output = wave.open(str(clip), "wb")
            self.output.setparams((1, 2, SAMPLE_RATE, 0, "NONE", ""))
        self.output.writeframesraw(data)
        self.samples += len(data) // 2

    def close(self):
        if self.output:
            self.output.close()
            self.output = None


async def capture(ctx: JobContext):
    room = str(uuid.UUID(ctx.job.room.name))
    client = httpx.AsyncClient()
    directory = SPOOL / room / str(uuid.uuid4())
    marker = directory / "capturing"
    tasks = {}
    draining = set()
    started = False
    failed = False

    async def consume(track, speaker):
        stream = rtc.AudioStream(track, sample_rate=SAMPLE_RATE, num_channels=1)
        mic = Microphone(directory, speaker)
        try:
            async for event in stream:
                mic.write(bytes(event.frame.data), datetime.now(timezone.utc))
        finally:
            mic.close()
            await stream.aclose()

    def subscribe(track, publication, participant):
        if (
            publication.source != rtc.TrackSource.SOURCE_MICROPHONE
            or participant.kind != rtc.ParticipantKind.PARTICIPANT_KIND_STANDARD
            or publication.sid in tasks
        ):
            return
        task = asyncio.create_task(consume(track, participant.identity))
        tasks[publication.sid] = task

        def finished(done):
            nonlocal failed
            if tasks.get(publication.sid) is done:
                tasks.pop(publication.sid)
            if not done.cancelled() and done.exception() is not None:
                failed = True
                logger.error("Microphone capture failed")
                ctx.shutdown(reason="microphone capture failed")

        task.add_done_callback(finished)

    def unsubscribe(track, publication, participant):
        task = tasks.pop(publication.sid, None)
        if task:
            draining.add(task)
            task.add_done_callback(draining.discard)
            task.cancel()

    async def shutdown():
        try:
            if not started:
                return
            ctx.room.off("track_subscribed", subscribe)
            ctx.room.off("track_unsubscribed", unsubscribe)
            active = list(tasks.values())
            for task in active:
                task.cancel()
            await asyncio.gather(*active, *draining, return_exceptions=True)
            os.utime(directory.parent)
            marker.unlink(missing_ok=True)
            if failed:
                await status(client, room, "failed")
        finally:
            await client.aclose()

    ctx.add_shutdown_callback(shutdown)
    if await status(client, room, "ready") != 204:
        ctx.shutdown(reason="transcription not authorized")
        return
    try:
        directory.mkdir(mode=0o700, parents=True)
        marker.touch()
        ctx.room.on("track_subscribed", subscribe)
        ctx.room.on("track_unsubscribed", unsubscribe)
        started = True
        await ctx.connect(auto_subscribe=AutoSubscribe.AUDIO_ONLY)
        for participant in ctx.room.remote_participants.values():
            for publication in participant.track_publications.values():
                if publication.track:
                    subscribe(publication.track, publication, participant)
    except Exception:
        failed = True
        if not started:
            await status(client, room, "failed")
        ctx.shutdown(reason="microphone capture unavailable")
        raise
