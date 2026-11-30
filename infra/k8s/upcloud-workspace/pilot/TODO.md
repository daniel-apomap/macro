# Pilot work deferred

These items are outside the current pilot scope.

- Macro's password manager (Passwords). Leave the vault, employee route and browser flag off. Workspace sign-in does not use the vault.
- Email inbox, contacts, calendar sync and scheduling.
- Desktop and mobile apps against the private workspace.
- A rehearsed, coordinated restore of the database and file versions.
- Operator dashboards, health monitoring and alerts for the pilot (including upload failures, queue delays and overdue backups). One-time release checks do not install continuous monitoring.
- AI features beyond the Mistral chat agent:
  - Inline AI editing in notes, Canvas and spreadsheets. Upstream runs it as a Cloudflare Worker that joins the hosted sync service; it needs a port to the private room service.
  - Dictation and call transcription (OpenAI Whisper and Deepgram today); needs a Mistral speech adapter.
  - Duplicate-task detection (OpenAI embeddings and Cohere reranking); Mistral embeddings change the vector size and need a migration.
  - Automatic model choice, routine conditions, email Focus and the memory privacy check, which call a separate classification service.
  - Image generation (Gemini today); Mistral has no direct replacement.
- External integrations and coding agents (Slack, connectors, Cursor, Codex, cloud computers). Keep Cursor and Codex disabled.
- A three-party call check, once over UDP and once with UDP blocked.
