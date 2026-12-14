---
pr: 0
title: "fix(calls): keep call workers connected without video"
date: 2026-12-14
area: "calls"
crates:
  - "web"
  - "transcription_service"
paths:
  - "infra/k8s/upcloud-workspace/pilot/direct-media/kustomization.yaml"
  - "infra/k8s/upcloud-workspace/pilot/direct-media/processing-relay.yaml"
  - "infra/k8s/upcloud-workspace/pilot/recording/egress.yaml"
  - "infra/k8s/self-host/upgrade/pilot.py"
  - "infra/k8s/self-host/upgrade/test_preflight.py"
  - "apps/web/src/features/channel/Call/core/capture-status.ts"
severity: user-facing
source: written
---

# fix(calls): keep call workers connected without video

## Symptom

Capture appeared to start, but the archived call had neither media nor a transcript.

## Root cause

The recording component owned the relay rule used by both workers. Without
video, the transcriber could receive dispatches but could not establish the
media connection. The browser also displayed starting or unconfirmed
transcription as recording.

## Fix

Put the relay allowance in the direct media component. Distinguish the
available capture modes and show recording only after confirmation.

## How it was found

The worker reported a peer connection timeout. Its TCP connection to the
advertised relay timed out before the rule and succeeded afterwards.

## Prevention

Release validation checks the advertised host and both transports. Test
transcription without the recorder and with it. Verify the worker can join
an empty room, then capture synthetic media and check the stored MP4.

## Prior art

`02e40b6768d` separated video recording from transcription.
[#10727](https://github.com/macro-inc/macro/pull/10727) requires evidence of a nonempty file.
[#13439](https://github.com/macro-inc/macro/pull/13439) distinguishes failed starts from recording.
