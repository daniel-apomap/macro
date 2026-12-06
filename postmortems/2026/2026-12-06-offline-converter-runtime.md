---
pr: 0
title: "fix(convert): run the offline file job on Tokio"
date: 2026-12-06
area: "convert"
crates:
  - "convert_service"
paths:
  - "services/convert_service/src/file_job.rs"
severity: build
source: written
---

# Run the offline file job on Tokio

## Symptom

The Drive preview binary failed to compile after the upstream update.

## Root cause

The shared LibreOfficeKit supervisor now waits for the child asynchronously.
The file job still called it like a synchronous function.

## Fix

Start a current-thread Tokio runtime for the file CLI and await the shared
supervisor. The file job does not initialize the hosted server or queues.

## How it was found

The release build reported Rust error E0277 at the file job's call site.

## Prevention

The private preview build compiles the file CLI. Its existing container
fixtures exercise the CLI with real Word and PowerPoint conversions.

## Prior art

[#13344](https://github.com/macro-inc/macro/pull/13344) gives each conversion
its own LibreOffice profile. Reuse the supervisor to preserve that isolation
and its timeout behavior.
