---
pr: 0
title: "fix(web): show available call summaries and workspace recipients"
date: 2026-12-07
area: web
crates: [web]
paths:
  - apps/web/src/features/block-call/component/CallRecording/CallRecordingSummary.tsx
  - apps/web/src/features/block-channel/component/Compose.tsx
  - apps/web/src/features/channel/Input/DraftComposer.tsx
  - apps/web/src/features/channel/message-recipients.ts
  - apps/web/src/features/next-soup/soup-view/NewCallButton.tsx
  - apps/web/src/lib/core/component/RecipientSelector.tsx
  - apps/web/src/lib/queries/contacts/workspace-employees.ts
  - apps/web/src/lib/queries/auth/user-name-cache.ts
  - apps/web/src/lib/i18n/locales/en/channel-composer.ts
  - apps/web/src/lib/i18n/locales/en/common.ts
  - apps/web/src/lib/i18n/locales/en/calls.ts
  - apps/web/src/lib/i18n/fork-de/channelComposer.ts
  - apps/web/src/lib/i18n/fork-de/common.ts
  - apps/web/src/lib/i18n/fork-de/calls.ts
  - apps/web/src/lib/i18n/locales/translated-from.json
  - docs/agent-guide/calls.md
  - docs/agent-guide/self-hosted.md
severity: user-facing
source: written
---

## Symptom

Short calls could show a summary spinner indefinitely. New teammates could be
visible in Settings but absent from the message and call pickers. Draft labels
stayed in English in a German interface.

## Root cause

A transcript without a summary was treated as proof of a running job, although
the summarizer can return no text. With no hosted flag provider, contact reads
use the legacy connection graph, which does not include roster membership by
itself. A complete email was accepted separately as a manually typed recipient.
The composer labels were literals rather than dictionary entries.

## Fix

Render the saved summary or an empty state. Include scoped roster matches in the
shared self-hosted people list, not just the two reported pickers. Resolve missing
selected labels against the same roster. Use the existing profile name reader
within the workspace-auth batch limit. Translate the composer at render time.

## How it was found

Compared the reported screens with the saved-call record, contact source,
server flag fallback, and team and profile readers.

## Prevention

No new test was requested. The two pickers share one roster option provider;
the summary view no longer infers job state.

## Prior art

[PR 10273](https://github.com/macro-inc/macro/pull/10273) fixed a contact search
window rebuilt on each keystroke. Keep roster options separate from the existing
personal contact window rather than rebuilding that window to add teammates.
