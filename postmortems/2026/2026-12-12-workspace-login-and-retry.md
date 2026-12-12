---
pr: 0
title: "fix(web): reload workspace flags before publishing a login"
date: 2026-12-12
area: "web"
paths:
  - apps/web/src/features/auth/create-app-auth-context.ts
  - apps/web/src/features/auth/core/email-code.ts
  - apps/web/src/features/workspace-features/startup.ts
  - apps/web/src/lib/queries/team/invites.ts
  - apps/web/src/features/home/components/HomeList.tsx
severity: user-facing
source: written
---

## Symptom

The first signed-in screen could use build defaults. Short codes could be
submitted. Pending invitations could be stale and Home retries looked inert.

## Root cause

Startup could run without a session. The hosted login transition accepts
shorter codes than the private service. Invitations commit before SMTP
acknowledgement but the list refreshed only on success. A Home retry with
cached results had no progress state. There is no evidence of a lost click.

## Fix

Apply workspace settings before invalidating login queries, restrict private
codes, refresh pending invitations on failure, and show retry progress.

## How it was found

Review of the signed-out startup, verification and retry paths.

## Prevention

The existing login and flag tests cover invalid lengths and successive
sessions. The hover and pending states need a real pointer to check.

## Prior art

The service switched to eight characters in `e2a1b275a`; the client still
allowed manual submission during the hosted rollout.
