---
pr: 0
title: "fix(email): keep mail ids when a folder is missing from one listing"
date: 2026-12-30
area: "email"
crates:
  - "imap_engine_outbound"
paths:
  - "crates/email/imap_engine/outbound/src/postgres/folder_index.rs"
  - "crates/email/imap_engine/outbound/src/postgres/test/folder_index.rs"
  - "crates/email/imap_engine/outbound/src/postgres/test/folder_index/returning_folder.rs"
  - "docs/architecture/imap-engine.md"
severity: user-facing
source: written
---

# fix(email): keep mail ids when a folder is missing from one listing

## Symptom

An IMAP mailbox stopped getting new mail. Its workers logged "IMAP service is
temporarily unavailable" about once a second, while other mailboxes at the same
provider synchronized normally.

## Root cause

The provider left folders out of one LIST. The engine marked their locations as
vanished, which keeps each message's id for ten minutes, and the folders came
back with the same UIDVALIDITY and UIDs within that time. A full scan writes a
new UID as a pending row first and reads its header afterwards. In PostgreSQL
both use the location's primary key, so the pending row overwrote the vanished
one and the id it held. Every message took a fresh id.

The old message entries were left with no location. Expiry works from vanished
locations and never found them, and reading one answers "connection
unavailable", which is retried forever. Those retries held the mailbox's import
slots, so new mail waited behind them.

The in-memory repository of the core tests keeps pending rows apart from
locations, so the same scenario passes there.

## Fix

Before a location row overwrites a vanished one, its id moves to a reservation
for the same folder, as a MOVE without COPYUID makes. The arrival claims it by
fingerprint once its header is read. If another message has the UID now, the
fingerprint differs, the arrival takes its own id and the reservation expires.

## How it was found

Worker logs after a release showed one mailbox failing; the ids in its index
had been minted within two minutes, days earlier, for mail stored long before.

## Prevention

`returning_folder.rs` removes a folder from the listing and brings it back, on
PostgreSQL: with the same mail, and with other mail at the same UIDs.

A mailbox already in this state does not repair itself. Point the locations back
at the stored ids (match folder, received time, size and header bytes); do not
answer "not found" for the old ids, which marks the stored mail as gone.

## Prior art

None found.
