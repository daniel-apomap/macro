# Mistral call transcription

Add this component after `meetings/storage`. It makes transcription available
when the call initiator or an eligible participating workspace owner/admin opts
in separately for each live call. The worker refuses
to open a speech session until it claims the exact call's opt-in in DSS.
The worker uses one live audio stream
per participant on the installation's LiveKit, direct Voxtral speech recognition,
and the sealed DSS transcript ingest. It does not use Deepgram, LiveKit
Inference, voice embeddings or LiveKit Agents session recording. It needs no
recording bucket or agent harness.

1. Approve sending call audio to Mistral for this installation, including the
   applicable retention terms and notice to all participants. Supply
   `workspace-call-transcription` with `mistral-api-key` and a separate random
   `internal-call-secret`. Only the worker gets the Mistral speech key.
2. Build the lean worker from `services/transcription_service` with
   `--build-arg TRANSCRIPTION_REQUIREMENTS=requirements-selfhost.txt`, replace
   the placeholder image with the reviewed digest and set one replica in the
   test overlay. The worker uses `voxtral-mini-transcribe-realtime-3-0` and a
   local Silero model for end-of-speech detection. Set `CALL_TRANSCRIPTION_LANGUAGE=de`
   on the transcriber for German calls. Omit it or use `auto` for multilingual
   calls. The language applies to each new speaker's stream, not the web UI
   or past recordings. The old 1.5.7 plugin ignored language in realtime mode;
   upgrade the image with the setting. Keep `/call/{room}/transcript`
   and the worker's health port off the public gateway.
3. The included Cilium policy permits DNS and TLS only to `api.mistral.ai`
   outside the namespace. Use an equivalent restriction on other CNIs.
   Verify worker registration and dispatch on LiveKit. Use speech generated
   for the test to check live captions, final segment rows, and a provider
   refusal. End a call mid-speech to check the last turn: the ingest path
   accepts segments only while the call is active.

To disable new transcription, remove the component or dispatch setting and
roll DSS. Drain the worker, then remove its access to Mistral. Previously saved
transcripts are not erased by disabling the worker, and DSS keeps them.
