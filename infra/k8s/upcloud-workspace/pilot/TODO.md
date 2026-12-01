# Pilot work deferred

These items are outside the current pilot scope.

- Macro's password manager (Passwords). Leave the vault, employee route and browser flag off. Workspace sign-in does not use the vault.
- Email inbox, contacts, calendar sync and scheduling. CRM email ingestion
  depends on the inbox.
- Desktop and mobile apps against the private workspace.
- A rehearsed, coordinated restore of the database and file versions.
- Operator dashboards, health monitoring and alerts for the pilot (including upload failures, queue delays and overdue backups). One-time release checks do not install continuous monitoring.
- AI features beyond the Mistral chat agent ([agents component](agents/)):
  - Inline AI editing in notes, Canvas and spreadsheets. Upstream runs it as a Cloudflare Worker that joins the hosted sync service; it needs a port to the private room service.
  - Dictation and call transcription (OpenAI Whisper and Deepgram today); needs a Mistral speech adapter.
  - Duplicate-task detection (OpenAI embeddings and Cohere reranking); Mistral embeddings change the vector size and need a migration.
  - Automatic model choice, routine conditions, email Focus and the memory privacy check, which call a separate classification service.
  - Image generation (Gemini today); Mistral has no direct replacement.
- External integrations and coding agents (Slack, connectors, Cursor, Codex, cloud computers). Keep Cursor and Codex disabled.
- A three-party call check, once over UDP and once with UDP blocked.

## Accepted operating limits

The owner accepted these for the pilot. Revisit them before wider rollout.

- **No high availability.** `workspace-storage`, Kafka, Dragonfly, the
  connection gateway, the notification service and LiveKit run one replica
  each; a restart or node drain interrupts them briefly. Only the web gateway,
  `workspace-auth` and `workspace-documents` run two.
- **Dragonfly has no persistence.** It holds live streams, pub/sub and
  counters; a restart drops them, and clients reconnect.
- **No telemetry collector.** Services try to export OTLP traces and log
  export failures; ignore those until monitoring (above) adds a collector, then
  point the exporters at it.

## Never

- Google, Microsoft or other external sign-in. Sign-in stays email OTP,
  invitation only.
