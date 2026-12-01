import os
import unittest
from unittest.mock import AsyncMock, Mock, patch, sentinel

import mistral_speech
import transcriber


class TranscriberConfigurationTest(unittest.TestCase):
    def test_configures_multilingual_deepgram_transcription(self):
        with (
            patch.object(
                transcriber.inference,
                "STT",
                return_value=sentinel.stt,
            ) as create_stt,
            patch.object(transcriber.Agent, "__init__", return_value=None) as init_agent,
        ):
            transcriber.Transcriber(
                participant_identity="participant-id",
                channel_id="channel-id",
                http_client=sentinel.http_client,
            )

        create_stt.assert_called_once()
        args, kwargs = create_stt.call_args
        self.assertEqual(args, ("deepgram/nova-3",))
        self.assertEqual(kwargs["language"], "multi")
        self.assertTrue(kwargs["extra_kwargs"]["diarize"])
        self.assertNotIn("detect_language", kwargs["extra_kwargs"])
        init_agent.assert_called_once_with(
            instructions="Transcribe user speech.",
            stt=sentinel.stt,
        )

    def test_mistral_requires_a_direct_provider_key(self):
        with patch.dict(os.environ, {}, clear=True):
            with self.assertRaisesRegex(ValueError, "MISTRAL_API_KEY"):
                mistral_speech.check_environment()

    def test_selected_mistral_never_falls_back_to_hosted_inference(self):
        with patch.object(transcriber, "TRANSCRIPTION_PROVIDER", "mistral"):
            with self.assertRaisesRegex(ValueError, "direct speech recognizer"):
                transcriber.Transcriber(
                    participant_identity="participant-id",
                    channel_id="channel-id",
                    http_client=sentinel.http_client,
                )


class TranscriberSessionTest(unittest.IsolatedAsyncioTestCase):
    async def test_private_worker_cannot_open_an_audio_session_without_authorization(self):
        context = Mock()
        context.connect = AsyncMock()
        context.job.room.name = "disposable-room"
        client = Mock(aclose=AsyncMock(), post=AsyncMock(return_value=Mock(status_code=403)))

        with (
            patch.object(transcriber, "TRANSCRIPTION_PROVIDER", "mistral"),
            patch.object(transcriber.httpx, "AsyncClient", return_value=client),
            patch.object(transcriber.MultiUserTranscriber, "start") as start,
        ):
            await transcriber.entrypoint(context)

        start.assert_not_called()
        context.connect.assert_not_awaited()
        context.shutdown.assert_called_once()
        await context.add_shutdown_callback.call_args.args[0]()
        client.aclose.assert_awaited_once()

    async def test_mistral_session_uses_voxtral_and_disables_session_recording(self):
        ctx = Mock()
        ctx.proc.userdata = {"vad": sentinel.vad}
        ctx.room.name = "disposable-room"
        worker = transcriber.MultiUserTranscriber(ctx, sentinel.http_client)
        participant = Mock(identity="disposable-participant")
        session = Mock(start=AsyncMock())

        with (
            patch.object(transcriber, "TRANSCRIPTION_PROVIDER", "mistral"),
            patch.object(mistral_speech.mistralai, "STT", return_value=sentinel.voxtral) as voxtral,
            patch.object(transcriber.inference, "STT", side_effect=AssertionError("hosted fallback")),
            patch.object(transcriber, "AgentSession", return_value=session) as create_session,
            patch.object(transcriber.Agent, "__init__", return_value=None) as agent,
        ):
            await worker._start_session(participant)

        create_session.assert_called_once_with(turn_handling={"turn_detection": "stt"})
        voxtral.assert_called_once_with(
            model="voxtral-mini-transcribe-realtime-2602", vad=sentinel.vad
        )
        agent.assert_called_once_with(
            instructions="Transcribe user speech.", stt=sentinel.voxtral
        )
        self.assertIs(session.start.call_args.kwargs["record"], False)


if __name__ == "__main__":
    unittest.main()
