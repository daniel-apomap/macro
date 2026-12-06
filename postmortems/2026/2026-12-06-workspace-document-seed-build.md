---
pr: 0
title: "fix(documents): adapt room seeding to content failures"
date: 2026-12-06
area: "documents"
crates:
  - "workspace_documents"
paths:
  - "services/workspace-documents/src/store/management.rs"
severity: build
source: written
---

# Fix the room service build after the content model change

## Symptom

The room service did not build after the upstream document content update.

## Root cause

The content decoder gained an optional failure reason. The room seed store
still called the decoder with two arguments.

## Fix

Pass no failure reason for this lookup. The seed store only stages content
in the pending state and never uses failure details. The SQL, lock, and
seed acceptance rules are unchanged.

## How it was found

The offline release build reported Rust error E0061 at the call site.

## Prevention

Compiling the room service checks the decoder contract. A new behavior test
would not add coverage for the signature mismatch.

## Prior art

`81b67c835` handles the same content-model change in private upload
publication. Both paths use the shared state model and reject failed
content rather than trying to publish it.
