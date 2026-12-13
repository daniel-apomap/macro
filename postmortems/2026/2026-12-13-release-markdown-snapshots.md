---
pr: 0
title: "fix(lexical): release snapshot subscriptions and documents"
date: 2026-12-13
area: "lexical"
crates:
  - "lexical-core"
paths:
  - "packages/lexical-core/markdown-loro-snapshot.ts"
severity: user-facing
source: written
---

## Symptom

The renderer retained memory across repeated Markdown snapshot requests.

## Root cause

Each conversion subscribed a mirror to a temporary Loro document. The
subscription kept the mirror and its state reachable after export.

## Fix

Dispose the mirror after synchronization and free the document after export.
Separate finally blocks cover failed imports and failed conversions as well.

## How it was found

Repeated synthetic requests to the bundled snapshot endpoint showed linear
growth in retained objects after garbage collection.

## Prevention

Compare heap object counts after equal batches of snapshot requests, allowing
the event loop to run finalizers between batches. Avoid a fixed RSS assertion
in unit tests because the runtime can retain freed pages.

## Prior art

[#6751](https://github.com/macro-inc/macro/pull/6751) established that the
mirror must unsubscribe before the document is freed.
