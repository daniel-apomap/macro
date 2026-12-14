# Mistral call transcription

Add this component after `meetings/storage`. It makes transcription available
when the call initiator or an eligible participating workspace owner/admin opts
in separately for each live call. The LiveKit agent claims the exact room's
opt-in in DSS before collecting microphone tracks. It does not receive a
Mistral key. The `post-call` container waits for DSS to confirm archival and
retained consent before sending audio to `voxtral-small-transcribe-3-0`.
No realtime transcription, recording bucket, voice embeddings or hosted
inference fallback is involved. A separate MP3 recorder remains optional.

The two containers share a private 2 GiB `emptyDir` on the worker node.
Keep one replica so stopped and resumed stretches share the same directory.
Allow about 115 MB per microphone hour (16 kHz mono PCM). Drain rooms and
wait until `/audio` is empty before replacing the pod. Losing the pod loses
pending transcription. Audio is split into at most eight-minute files and
submitted without participant identifiers. Retries reuse completed results.
The worker removes temporary files after delivery, deletion, five failed
attempts or 24 hours. An installation must budget the volume for peak use.

1. Approve sending call audio to Mistral for this installation, including the
   applicable retention terms and notice to all participants. Supply
   `workspace-call-transcription` with `mistral-api-key` and a separate random
   `internal-call-secret`. Only the worker gets the Mistral speech key.
2. Build the lean worker from `services/transcription_service` with
   `--build-arg TRANSCRIPTION_REQUIREMENTS=requirements-selfhost.txt`, replace
   the placeholder image with the reviewed digest and set one replica in the
   test overlay. Both containers use the same digest. Omit
   `CALL_TRANSCRIPTION_LANGUAGE` on `post-call` for automatic detection or
   pin a two-letter code for single-language calls. Upgrade DSS and the
   worker together with no active calls. Keep `/call/{room}/transcript`,
   its `/status` route and the worker's health port off the public gateway.
3. The included Cilium policy permits DNS and TLS only to `api.mistral.ai`
   outside the namespace. Use an equivalent restriction on other CNIs.
   Verify worker registration and dispatch on LiveKit. Use speech generated
   for the test to check speaker names, pauses, timestamps, transcript
   delivery and a provider refusal. DSS stores the archive's transcript
   once, then starts summarization. It does not rewrite past transcripts.

To disable new transcription, remove the component or dispatch setting and
roll DSS. Drain the worker, then remove its access to Mistral. Previously saved
transcripts are not erased by disabling the worker, and DSS keeps them.
