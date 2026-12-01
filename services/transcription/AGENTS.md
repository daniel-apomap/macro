# Call transcription worker

`transcriber.py` runs an STT-only LiveKit agent and posts finalized segments
to the private DSS call API. Keep the existing hosted Deepgram path as the
default. `CALL_TRANSCRIPTION_PROVIDER=mistral` uses `mistral_speech.py`, a
direct Voxtral plugin, with the LiveKit worker's local Silero model and no
session recording or voice embeddings. Never fall back to hosted inference.

Use the [self-hosted transcription component](../../infra/k8s/self-host/meetings/transcription/README.md)
for the lean worker image, secret injection and network policy. Run
`python -m unittest -v test_transcriber` in this directory with the selected
requirements installed. Use generated test audio only, and do not send it to
an external provider without approval.
