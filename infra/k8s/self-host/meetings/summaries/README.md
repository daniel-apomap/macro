# Mistral call summaries

Add this component after `meetings/storage` and `agents` only once the
installation has qualified the Mistral harness and approved transcript dispatch.
The agents component supplies `MODEL_PROVIDERS=mistral`, the tier models, and
`MISTRAL_API_KEY` to DSS. DSS uses the same strict router code in process for
the summary step for a retained, opted-in transcript. To avoid leaving
transcript-derived text in ordinary history, this profile does not generate
titles or run model-based speaker attribution. It does not send
recording bytes to Mistral or make an HTTP request to the harness. A missing
or mixed provider configuration fails startup instead of falling back to a
hosted provider.

On the exact candidate images, close a call with synthetic finalized
transcript segments. Check the persisted summary and unchanged organizer title, the record's
membership checks, and denied or unavailable Mistral. Failure must not break
call archiving or cause a second provider call. No summary should appear for
silence or without a transcript.

Remove this component to return to `DSS_CALL_SUMMARIZER=disabled`. DSS stops
sending new summaries, titles and speaker attribution requests. Existing results
remain in MacroDB, and separately configured speech and recording still run.
The 30-day database expiry clears generated summaries together with transcripts.
