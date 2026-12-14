import asyncio
import json
import os
import tempfile
import unittest
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import Mock, AsyncMock, MagicMock, patch, sentinel

import httpx
import microphones
import mistral_speech
import transcriber
from livekit.agents import StopResponse, UserStateChangedEvent, llm, stt
from livekit.agents.types import TimedString


def make_transcriber(http_client=sentinel.http_client):
    with (
        patch.object(transcriber.inference, "STT", return_value=sentinel.stt) as create_stt,
        patch.object(transcriber.Agent, "__init__", return_value=None) as init_agent,
    ):
        agent = transcriber.Transcriber(
            participant_identity="participant-id",
            channel_id="channel-id",
            http_client=http_client,
        )
    return agent, create_stt, init_agent


def recording_http_client():
    http_client = MagicMock()
    http_client.post = AsyncMock(return_value=MagicMock())
    return http_client


def posted_segments(http_client):
    return [call.kwargs["json"] for call in http_client.post.call_args_list]


def final_transcript(text, start, end):
    """A FINAL whose words span `start`..`end` seconds of the STT stream."""
    words = [
        TimedString(word, start_time=start, end_time=end) for word in text.split()
    ]
    return stt.SpeechEvent(
        type=stt.SpeechEventType.FINAL_TRANSCRIPT,
        alternatives=[stt.SpeechData(language="pt", text=text, words=words)],
    )


async def receive_final(agent, event):
    """Run one FINAL through the agent's stt_node, as the session would."""

    async def provider_stt_node(self, audio, model_settings):
        yield event

    async def no_audio():
        return
        yield

    with patch.object(transcriber.Agent, "stt_node", provider_stt_node):
        async for _ in agent.stt_node(no_audio(), None):
            pass


async def complete_turn(agent, text):
    message = llm.ChatMessage(role="user", content=[text])
    try:
        await agent.on_user_turn_completed(llm.ChatContext(), message)
    except StopResponse:
        pass


class Clock(datetime):
    """Stands in for the transcriber's `datetime` so tests set "now"."""

    current = datetime(2026, 1, 1, 12, 0, tzinfo=timezone.utc)

    @classmethod
    def now(cls, tz=None):
        return cls.current


def heard_speech_at(agent, at):
    agent._on_user_state_changed(
        UserStateChangedEvent(
            old_state="listening", new_state="speaking", created_at=at.timestamp()
        )
    )


class TranscriberConfigurationTest(unittest.TestCase):
    def test_transcribes_with_assemblyai_detecting_the_language(self):
        _, create_stt, init_agent = make_transcriber()

        create_stt.assert_called_once()
        args, kwargs = create_stt.call_args
        self.assertEqual(args, ("assemblyai/assemblyai-stt-3-7-realtime-agent",))
        # A language would turn off detection and code-switching.
        self.assertNotIn("language", kwargs)
        self.assertEqual(kwargs["extra_kwargs"]["max_turn_silence"], 1000)
        init_agent.assert_called_once_with(
            instructions="Transcribe user speech.",
            stt=sentinel.stt,
        )


class SegmentTimingTest(unittest.TestCase):
    def setUp(self):
        patcher = patch.object(transcriber, "datetime", Clock)
        patcher.start()
        self.addCleanup(patcher.stop)
        self.start = Clock.current

    def at(self, seconds):
        return self.start + timedelta(seconds=seconds)

    def test_segment_starts_at_the_speech_onset_not_the_stream_start(self):
        http_client = recording_http_client()
        agent, _, _ = make_transcriber(http_client)

        async def run():
            # The participant is silent for 10 s, then speaks for 2 s; the
            # model reports the turn from the stream's offset 0.0.
            heard_speech_at(agent, self.at(10))
            Clock.current = self.at(12)
            await receive_final(agent, final_transcript("bom dia a todos", 0.0, 12.0))
            await complete_turn(agent, "bom dia a todos")

        asyncio.run(run())

        [segment] = posted_segments(http_client)
        self.assertEqual(segment["startedAt"], self.at(10).isoformat())
        self.assertEqual(segment["endedAt"], self.at(12).isoformat())

    def test_noise_before_the_turn_does_not_become_its_start(self):
        http_client = recording_http_client()
        agent, _, _ = make_transcriber(http_client)

        async def run():
            # A cough at 5 s trips VAD but yields no text; speech starts at 10 s.
            heard_speech_at(agent, self.at(5))
            heard_speech_at(agent, self.at(10))
            Clock.current = self.at(12)
            await receive_final(agent, final_transcript("bom dia a todos", 0.0, 12.0))
            await complete_turn(agent, "bom dia a todos")

        asyncio.run(run())

        [segment] = posted_segments(http_client)
        self.assertEqual(segment["startedAt"], self.at(10).isoformat())

    def test_next_turns_onset_heard_before_completion_is_kept_for_it(self):
        http_client = recording_http_client()
        agent, _, _ = make_transcriber(http_client)

        async def run():
            heard_speech_at(agent, self.at(10))
            Clock.current = self.at(12)
            await receive_final(agent, final_transcript("primeira frase", 0.0, 12.0))
            # The second turn starts before the first turn's callback runs.
            heard_speech_at(agent, self.at(12.5))
            Clock.current = self.at(12.6)
            await complete_turn(agent, "primeira frase")

            # The model starts the second turn's words where the first ended.
            Clock.current = self.at(14)
            await receive_final(agent, final_transcript("segunda frase", 12.0, 14.0))
            await complete_turn(agent, "segunda frase")

        asyncio.run(run())

        first, second = posted_segments(http_client)
        self.assertEqual(first["startedAt"], self.at(10).isoformat())
        self.assertEqual(second["startedAt"], self.at(12.5).isoformat())
        self.assertEqual(second["endedAt"], self.at(14).isoformat())


class DiarizedSpeakerTest(unittest.TestCase):
    def test_turn_too_short_to_embed_keeps_the_previous_speaker(self):
        http_client = recording_http_client()
        agent, _, _ = make_transcriber(http_client)
        embeddings = [[1.0, 0.0, 0.0], None]

        async def complete_turns():
            with patch.object(
                agent,
                "_compute_voice_embedding",
                AsyncMock(side_effect=embeddings),
            ):
                for text in ("first long turn", "yeah"):
                    await complete_turn(agent, text)

        asyncio.run(complete_turns())

        posted = posted_segments(http_client)
        self.assertEqual([segment["content"] for segment in posted], ["first long turn", "yeah"])
        self.assertIsNotNone(posted[0]["diarizedSpeakerId"])
        self.assertEqual(posted[1]["diarizedSpeakerId"], posted[0]["diarizedSpeakerId"])


class PrivateTranscriberConfigurationTest(unittest.TestCase):
    def test_auto_does_not_pin_a_language(self):
        with patch.dict(os.environ, {"CALL_TRANSCRIPTION_LANGUAGE": "auto"}):
            self.assertIsNone(mistral_speech.language())

    def test_invalid_language_fails_before_connecting(self):
        for value in ("", "de-DE", "123", "dé"):
            with patch.dict(os.environ, {"CALL_TRANSCRIPTION_LANGUAGE": value}):
                with self.assertRaisesRegex(ValueError, "CALL_TRANSCRIPTION_LANGUAGE"):
                    mistral_speech.language()

    def test_mistral_requires_a_direct_provider_key(self):
        with patch.dict(os.environ, {}, clear=True):
            with self.assertRaisesRegex(ValueError, "MISTRAL_API_KEY"):
                mistral_speech.check_environment()

    def test_selected_mistral_never_falls_back_to_hosted_inference(self):
        with patch.object(transcriber, "TRANSCRIPTION_PROVIDER", "mistral"):
            with self.assertRaisesRegex(ValueError, "Live speech recognition is disabled"):
                transcriber.Transcriber(
                    participant_identity="participant-id",
                    channel_id="channel-id",
                    http_client=sentinel.http_client,
                )


class TranscriberSessionTest(unittest.IsolatedAsyncioTestCase):
    async def test_private_worker_cannot_open_an_audio_session_without_authorization(self):
        context = Mock()
        context.connect = AsyncMock()
        context.job.room.name = str(uuid.uuid4())
        client = Mock(aclose=AsyncMock(), post=AsyncMock(return_value=Mock(status_code=403)))

        with (
            patch.object(transcriber, "TRANSCRIPTION_PROVIDER", "mistral"),
            patch.dict(os.environ, {"MACRO_API_URL": "http://storage", "INTERNAL_CALL_SECRET": "test"}),
            patch.object(transcriber.httpx, "AsyncClient", return_value=client),
            patch.object(transcriber.MultiUserTranscriber, "start") as start,
        ):
            await transcriber.entrypoint(context)

        start.assert_not_called()
        context.connect.assert_not_awaited()
        context.shutdown.assert_called_once()
        await context.add_shutdown_callback.call_args.args[0]()
        client.aclose.assert_awaited_once()

    async def test_only_archived_calls_upload_voice_and_keep_speaker_clocks_on_retry(self):
        requests = []
        deliveries = []
        archive = 409

        def respond(request):
            if request.url.host == "storage":
                message = json.loads(request.content)
                if message == "check_archive":
                    return httpx.Response(archive)
                deliveries.append(message["complete"])
                return httpx.Response(503 if len(deliveries) == 1 else 204)
            self.assertEqual(str(request.url), "https://api.mistral.ai/v1/audio/transcriptions")
            self.assertIn(b"voxtral-small-transcribe-3-0", request.content)
            self.assertIn(b"RIFF", request.content)
            self.assertNotIn(b"private-member", request.content)
            self.assertNotIn("x-macro-internal-call", request.headers)
            requests.append(request)
            return httpx.Response(200, json={
                "segments": [{"start": 0.1, "end": 0.9, "text": " Hallo."}]
            })

        env = {"MACRO_API_URL": "http://storage", "INTERNAL_CALL_SECRET": "test", "MISTRAL_API_KEY": "test"}
        with tempfile.TemporaryDirectory() as tmp, patch.dict(os.environ, env):
            directory = Path(tmp) / str(uuid.uuid4())
            at = datetime(2026, 1, 1, tzinfo=timezone.utc)
            for name, speaker, offsets in [
                ("a", "private-member-1", [1, 11]), ("b", "private-member-2", [6])
            ]:
                stretch = directory / name
                stretch.mkdir(parents=True)
                mic = microphones.Microphone(stretch, speaker)
                for offset in offsets:
                    mic.write(bytes(32000), at + timedelta(seconds=offset))
                mic.close()
            async with httpx.AsyncClient(transport=httpx.MockTransport(respond)) as client:
                self.assertFalse(await mistral_speech.finish_room(client, directory))
                archive = 410
                self.assertTrue(await mistral_speech.finish_room(client, directory))
                self.assertFalse(requests)
                archive = 204
                with self.assertRaisesRegex(ValueError, "delivery failed"):
                    await mistral_speech.finish_room(client, directory)
                self.assertTrue(await mistral_speech.finish_room(client, directory))
        self.assertEqual(len(requests), 3)
        self.assertEqual(deliveries[0], deliveries[1])
        self.assertEqual([x["speakerId"] for x in deliveries[0]], [
            "private-member-1", "private-member-2", "private-member-1"
        ])
        self.assertEqual([datetime.fromisoformat(x["startedAt"]) - at for x in deliveries[0]],
                         [timedelta(seconds=t) for t in (0.1, 5.1, 10.1)])


if __name__ == "__main__":
    unittest.main()
