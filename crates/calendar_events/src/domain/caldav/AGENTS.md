# CalDAV calendars (self-hosted)

Administrator-managed CalDAV accounts on IMAP inboxes:
[plan](../../../../../docs/design/selfhost-caldav-calendar.md). Adapters live
in `outbound/caldav/` (HTTP, discovery, reader, client, profiles) and
`outbound/pg/caldav.rs`; composition in `services/calendar_service/src/selfhost.rs`.

## Checks

- `cargo test -p calendar_events --features caldav,postgres caldav` (live DB).
- Lab: `docker/caldav-lab/README.md` (ignored tests, never against a real provider).

## Gotchas

- `CalendarGrantBinding.grant_generation` is the credential generation; every
  sync commit and Macro write fences on it and on the link's `sync_generation`.
  A mail password change moves `sync_generation`: rebind, never assume it.
- Two-strike reauth: the first 401 is transient; a second consecutive one
  rejects the credential and badges the account. Only an administrator re-save
  (new generation) clears it.
- Writes edit the provider's resource tree (`ical.rs` keeps unedited lines
  byte-identical) and always re-read the stored copy; never normalize what was
  sent.
- Replace and delete only through `ResourceRef::matched` (UID compared
  client-side against the stored member). Never trust a server's query filter
  or delete by a query result.
- A round that would remove more than `exceeds_round_bound` holds the calendar
  for review (`held_for_review_at`) instead of pruning.
- Client scheduling mode marks guests `SCHEDULE-AGENT=CLIENT` and queues iMIP in
  `calendar_caldav_itip_outbox`; server mode sends nothing.
- Provider quirks are data in `outbound/caldav/profiles.rs` only; a profile may
  only restrict detected features. Nothing branches on a provider name.
- Unreadable resources are skipped and their stored copy retired, never a
  calendar failure.
