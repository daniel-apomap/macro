---
pr: 0
title: "fix(selfhost): stop upstream sync when the merge preview fails"
date: 2026-12-13
area: "selfhost"
crates: []
paths:
  - "infra/k8s/self-host/upgrade/sync-upstream.sh"
  - "infra/k8s/self-host/upgrade/test_preflight.py"
  - "infra/k8s/self-host/upgrade/README.md"
severity: internal
source: written
---

## Symptom

The sync script created a branch and committed a merge that the migration
preview had already rejected. The second check stopped it after the merge.

## Root cause

The wrapper ignored every nonzero preview exit. Git can merge two
differently named SQL files that share one SQLx version.

## Fix

Require a successful preview before switching branches. Keep the check of
the resolved commit as well.

## How it was found

A disposable fork and upstream each added version 3 under different names.
The preview reported a duplicate but the checkout moved to a sync branch.

## Prevention

Run the sync script against that fixture and check the original branch,
commit and absence of a sync branch after rejection.

## Prior art

`86978ac5c19` pinned both commits while fetching history. The same pinned
commits must pass the preview before the checkout changes.
