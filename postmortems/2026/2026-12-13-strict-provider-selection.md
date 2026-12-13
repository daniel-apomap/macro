---
pr: 0
title: "fix(agents): reject blank model provider settings"
date: 2026-12-13
area: "agents"
crates:
  - "agent_loop"
paths:
  - "crates/ai/primitives/agent_loop/src/model/strict_routing.rs"
  - "crates/ai/primitives/agent_loop/src/model/strict_routing/test.rs"
  - "crates/ai/primitives/agent_loop/src/self_hosted.rs"
  - "infra/k8s/self-host/agents/README.md"
severity: user-facing
source: written
---

# fix(agents): reject blank model provider settings

## Symptom

An empty provider setting selected hosted routing instead of failing startup.

## Root cause

The shared selector filtered blank values out before provider validation.
The optional reader also treated an encoding error as absence.

## Fix

Use the fallible environment reader and select hosted routing only on absence.
The startup gate sends invalid settings through the same router validation.

## How it was found

Tracing the startup gate and router construction during release review.

## Prevention

Exercise absent, blank, whitespace, invalid, multiple and valid providers.

## Prior art

None found for `MODEL_PROVIDERS` or strict model routing.
