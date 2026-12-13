---
pr: 0
title: "fix(auth): disconnect mail independently during offboarding"
date: 2026-12-13
area: "auth"
paths:
  - "services/workspace-auth/main.mjs"
  - "services/workspace-auth/profile.mjs"
  - "services/workspace-auth/test/settings.test.mjs"
  - "infra/k8s/self-host/mail/network.yaml"
  - "infra/k8s/upcloud-workspace/pilot/cluster/data-policy.yaml"
severity: user-facing
source: written
---

## Symptom

The operator job could miss the immediate mailbox disconnect after a
partial failure. A linked address could pass the primary profile check.

## Root cause

The job ran mail cleanup only after all other revocations succeeded and
lacked its own network access. The identity check matched the user row
without comparing the address with the root profile.

## Fix

Match the primary address before blocking. Run independent cleanup after
the block commits. Include the job in the mail and database policies.

## How it was found

Review of a failed call cleanup and the installation network selectors.

## Prevention

Exercise a wrong subject, a linked address, a failed call and a retry.
Check both network directions and the database policy selector.

## Prior art

`3f12a62dfb8` made credential cleanup independent after the block but
left mail outside that group.
