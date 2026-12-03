# Pilot handoff: upstream DSS and private document rooms

This is a work plan for an agent with shell access to the pilot's runner. It
records decisions already made by the installation's owner, the live state,
and every remaining step. Read it fully before changing anything.

Read first: [`README.md`](README.md) (pilot runbook),
[`../../self-host/README.md`](../../self-host/README.md),
[`../../self-host/capabilities.md`](../../self-host/capabilities.md), and the
repository's `CLAUDE.md` and `CODING.md`.

## Upstream sync candidate

The candidate includes upstream `1274bcdec7`. This section describes the
source update, not the live installation below.

| Area | What changes in the candidate |
| --- | --- |
| Workspace search | Search reads through empty pages and combines matches for the same result. If it stops before the last page, **Search further** continues the read. PostgreSQL still limits the indexed sources and filters. Channel Find keeps its literal matching and **Unavailable** state; upstream's sender filter needs a separate PostgreSQL implementation. |
| Calls and chat | Upstream adjusts video layers to what each viewer displays, improves screen share quality and keeps a call connected when navigation leaves the current page unchanged. Chat restores the message position when returning to a channel. These changes do not raise the room limit or change capture consent or retention. |
| Tasks, Projects and CRM | The task picker can create a project. Upstream adds project references and **Referenced by**, better links into CRM discussions and focus fixes for the merge dialog. Qualify the new GraphQL paths with restricted roles. The private merge profile still admits companies only. If its availability check fails, the action is refused with a retryable error. |
| Documents | Word original downloads wait briefly while extraction is pending. A private PowerPoint download still exports the original PPTX, not its PDF preview. The shared sign-in card preserves installation branding and continues to use email OTP in the pilot. |
| Agents and integrations | The private harness still uses the workspace Mistral policy, with no hosted brain credentials or bring-your-own agent keys. The new hosted teammate, import, mail, calendar and vault integrations are not enabled. Task-date event routines are not qualified for the private profile. |

The migration set goes from 956 to 1,012 forward versions. Thirty-six of the
incoming versions sort below the deployed high-water mark. The PostgreSQL 18
rehearsal passed on synthetic data, including repeated SQLx application and
comparison with a fresh schema. It does not replace the
[coordinated restore and runtime qualification](../../self-host/upgrade/README.md#4-qualify-the-actual-release-before-promoting-it).

### Recovery rehearsal and package checks

- The private PostgreSQL clone restored both databases. The 956 source
  migration checksums matched; applying the candidate to the clone brought
  the ledger to 1,012. The media, folder-file, Drive version and static-file
  tables had no references to verify at that restore point.
- In two scratch buckets, the private object store copied the older of two
  synthetic versions. The restored size and SHA-256 matched. The test did
  not restore employee files or exercise access revocation through the app.
- The packaged `104f011596` web build served `/app/`, a direct Drive link,
  the manifest and six local call-background assets as UID 101 on a
  read-only root. The private UI no longer offers event triggers while the
  harness's event workers are unavailable.
- Both the serving DSS image and the packaged candidate passed the Home and
  Drive fixture on the upgraded schema. Folder writes, both live feeds,
  paging, revocation and session expiry passed. Separate runs of this fixture
  do not prove that every old pod can handle new writes after a rollback.
- The packaged `104f011596` harness became ready without hosted provider
  credentials. The scheduled one-shot fixture ran in Deno and saved the
  expected result in its history. It used no Mistral requests or browser.
- The packaged notification service passed readiness, synthetic authenticated
  preference reads and signed-out denial with its restricted database role.
- The packaged room service and Lexical started together; room endpoints
  refused requests without credentials. The packaged connection gateway
  admitted a verified synthetic session and rejected a signed-out WebSocket.
  Static files passed readiness and signed-out denial; unfurl and image proxy
  passed health checks at both mounts. These probes did not test file uploads
  or third-party fetches.
- The installed Voxtral adapter produced a final segment from generated
  speech. That check did not join a room, publish live captions, generate
  a summary or exercise agent chat in a signed-in browser.

All updated images below were pulled from the private registry by manifest
digest and matched the local images before rollout.

| Updated image | Manifest digest |
| --- | --- |
| Web | `sha256:65cee526840d22550a2e54783636ff38610646e38750aefc7df9afe845702339` |
| Lexical | `sha256:426e46e3873509c77ef4bd343dd43b381ab01c3ceca7b29bff3cbb727c348396` |
| Storage | `sha256:6016b4468d86383a097bf277ea5d4d9f6e96704f33f8312de9ed04d89bc073a0` |
| Documents | `sha256:36b24b9ca7e924eaaa911bfac41684227605d30863ffa0ca985ec9a12a1eb094` |
| Agents | `sha256:03a25c4751f3f2630b59430d7eb7dffa90aab29bc8fbf1c8b2e16dd1ea21fe3b` |
| Connection gateway | `sha256:0f3e69c0e526478a47189b75bbe245b6b8b47d77bb67cf28272abc3b40c09990` |
| Notifications | `sha256:d80b8553df94071c17d67f38aab7ecdf61920de0fa309c38d8e4b6d2b2a7dfaa` |
| Static files | `sha256:46288bf6313379388fbfc6b02014684ec201b4340718fbba9ff8ad522ac651b4` |
| Unfurl | `sha256:beb3db70d4af732620e3e6bb53ebd90e6853f60be4a193850e0483fafdf084a2` |
| Image proxy | `sha256:c505596808128d8d77acdcc1573566cf6fb23fc090874ad331351a54fa383753` |

## Current pilot release

The release branch `fully-self-hosted-macro` includes `a8a82976e3`. The pilot
serves `2.5.0+a8a82976e3`. The maintenance release replaced DSS and the web
gateway, and saved the digest pins in `pilot-release-overlay`. The harness
still uses its `104f011596` image. The gateway now sends canonical folder
metadata and soft trash to DSS; room and private routes stay in place.

| Updated image | Manifest digest |
| --- | --- |
| Web | `sha256:d0716a83d6266acf32c4d865e73f39b2c12f29b17b179a6e6c5f1eca821c389c` |
| DSS | `sha256:703fd4bf5ef2aaf178c7b1f15beff50088797e25ddaba6ac85d70e90c8eee085` |

Both grant scripts ran together as the migration owner. All 1,012 migration
checksums matched and no migrations ran. The DSS and harness logins lost
their defaults for future public tables and sequences and their access to
the migration ledger. Existing public application grants stayed unchanged.
The ACL namespace, temporary registry publisher and runner `/32` were
removed.

Both running image IDs matched the qualified images. All 17 Deployments
and 20 running pods were Ready. The public health, version and bundle
checks passed. Signed-out agent and GraphQL routes returned `401`; the
private GraphQL and verifier paths returned `404`. The previous ConfigMap
and image pins remain available for rollback.

The published digests passed the signed-in chat check on isolated
dependencies with a loopback Mistral fixture. The browser read the model
policy, created a chat, received the live reply and reopened it from
history. A second viewer received batches only while granted access and
received no new rows after revocation on the open socket. This did not
send a prompt to the live provider.

Database-only follow-up `31fa4f2b29` turned off write maintenance for the
unused `source_items` projection. An upstream trigger tried to create
temporary tables before filtering out agent sessions. The restricted
harness login could not create those tables, so session creation failed
before the provider call. The packaged browser reproduced the failure on
a disposable database with the pilot's permissions and passed after the
trigger change. The live update disabled all 20 projection triggers. All
1,012 migration checksums still matched. The harness login still has no
`TEMPORARY` privilege. No images changed and no pods restarted. Health
and signed-out checks passed; a live signed-in chat is still to verify.

### Previous upstream rollout

The earlier release `5d25a96c01` served `2.5.0+104f011596`. Its rollout
updated nine Deployments and saved their digest pins in the overlay.

The private point-in-time restore preserved both databases and three room
checkpoints and their updates through the upgrade. There were no external
file or recording references in that checkpoint, and a fresh inventory
rechecked that before migration. The separate synthetic restore exercised
versioned file bytes. Repeat the coordinated restore with managed file
versions once a recovery checkpoint references them.

SQLx matched the 956 previous checksums before migrating and all 1,012
afterward. A separate read verified the expected pins and replica counts
across all 17 Deployments, Ready containers in all 20 running pilot pods,
and removal of the restore and migration namespaces. The live health and
version paths returned `200`, the signed-out DSS and agent routes returned
`401`, and a private DSS path returned `404`. The temporary Kubernetes `/32`
and registry publisher were removed and their removal verified.

On the packaged harness, an isolated model turn through a loopback Mistral
API fixture saved the streamed reply in its session log. That check did not
call the live provider or use an employee browser.

A later isolated run of those web, DSS and harness images completed
workspace OTP and created an AI chat. The old DSS refused the browser's
`agentSessionLogAppended` subscription. Treat a successful create and a saved
reply as separate evidence from delivery. See the [pilot gap list](TODO.md)
and [signed-in release check](../../self-host/storage-api/README.md#enable-home-and-drive-subscriptions-separately).

The maintenance release uses the existing single-session visibility read for each
log batch. On PostgreSQL 18 with 10 million synthetic grants, 1.1 million
sessions and 100,000 channel memberships, the single-ID query ran in under
one millisecond with custom and generic plans. Both used the session primary
key and the entity grant index. This measures the visibility query, not stream
concurrency or end-to-end latency.

## Combined pilot release

The previous combined release used the web and Rust builds from
`1ea1d051d6c7`. The results below describe that rollout.

**Verified on the pilot:** all 948 previous MacroDB checksums matched;
SQLx applied the eight new migrations and all 956 checksums matched after
the run. Both gateway replicas served `2.5.0+1ea1d051`. Auth, rooms, DSS,
LiveKit, static files, image proxy, unfurl, the harness and the Drive parser
rolled out by digest. Signed-out requests to CRM, capture controls, agents
and routines were denied. The LiveKit admin API and private webhook were
not reachable at the public origin. A synthetic Mistral request from the
harness pod succeeded (14 input and 2 output tokens); it was not a browser
chat. The private recording and static-file buckets are provisioned.
OpenTofu's post-apply locked plan showed no changes. All 17 Kubernetes
Deployments matched their saved image digests and replica counts.

The pilot recording worker encoded a synthetic camera in a dedicated room.
DSS's object credential read an MP4 range from the private recording bucket.
The test room and its MP4 were removed. The bucket lifecycle expires `calls/`
objects after 30 days. The separate transcription worker registered on LiveKit.
The packaged DSS separately passed member and guest RTC, chat, capture
authorization, duplicate-start and revocation checks with disposable users.
On that disposable database the archived call had a 30-day deadline.
After advancing its receipt to expiry, the scheduled cleanup removed its
transcript, summary and recording pointer. The recording test did not
transcribe speech or verify a summary in the employee UI. No employee call
or browser session was used.

Both app nodes passed nine in-pod parser checks and the Service and pod
network tests. DSS could read a synthetic object's older version on the
pilot store. The packaged DSS, gateway and parser passed PDF, DOCX and PPTX
extraction, conversion, original downloads, body-only search and immediate
revocation using disposable users and storage. Public and member-only forms,
Tasks/Projects, CRM merge and email-policy checks also used disposable data,
not employee accounts. These were not signed-in pilot browser tests.

The combined gateway checks (59 tests) and `bun run --cwd infra check`
passed. At deployment the full diff against the previous release did not pass `just check`:
Biome reported six frontend formatting/import errors, and the runner's
Node 20.9.0 could not launch the Oxlint entry point.

The following two live image references are in `macro/build-handoff` in the
pilot registry:

| Image | Manifest digest | Packaged check |
| --- | --- | --- |
| Web | `sha256:b90deaf140759b2bf554ea8f0d961bfcd3ae2ab2925ae3104354e39446d26c0a` | As UID 101 with a read-only root, Nginx served `/app/`, a Drive deep link and 59 assets and metadata files matching the build, including the six local call-background files. Bundle version `2.5.0+1ea1d051`. HTTP only; no signed-in browser or camera check. |
| Agent harness | `sha256:6dfc756f2183171b7d3862d20dc305cf08afc192a4bbeb68d9b1b8781c060b17` | With a restricted database login, `/health` passed and an HTTP-created one-shot routine fired on schedule. Its history recorded Deno's result of 42 and no next run remained. No model request or browser delivery was tested on this digest. |

### Earlier candidate evidence

The matrix below records what had been checked before the combined rollout.
Its last column lists the gates at that time, not the current deployment.

| Area | Evidence on the integration tree | Before release |
| --- | --- | --- |
| Gateway and Forms | The combined overlay rendered. The route-all, agent, media and data-workflow Nginx suites passed with recording upstreams. The [public forms fixture](../../self-host/storage-api/data-workflows/public-forms/README.md) verified a signed-out submission and its stored row against DSS `8a7cd64`, with a non-owner login on disposable PostgreSQL 18. Members-only rejected both reading and submitting. | Repeat with the combined DSS image. Exercise a guest call, chat and invitations with real clients. |
| Files and link previews | Private attachment reads require current access to the original parent, even for the uploader. The Rust suite covered metadata, bytes, ranges, alternate URLs and revocation against local PostgreSQL and a private RustFS bucket. Profile settings passed with separate reader and writer logins. The Nginx suite verified session admission and no-store headers. | Apply the new file binding migration and both sets of grants. Keep legacy unbound objects private. Verify public preview fetches and blocked internal fetches under the installation's network policy. |
| Project descriptions | The [separate opt-in](../../self-host/storage-api/tasks-projects/descriptions/README.md) has narrow room grants. The two-listener Rust suite passed seeded initialization, edits between replicas, read-only and revoked access, and cold reconnect under distinct effective non-owner roles. The forms-only and combined renders each had one surface token route, and Form drafts passed with project descriptions disabled. | Run the linked GraphQL project fixture against the combined gateway, DSS and room images before enabling. |
| CRM and Features | The opt-in [company merge](../../self-host/storage-api/data-workflows/crm-merge/README.md), [email policy](../../self-host/storage-api/data-workflows/crm-email-policy/README.md) and [Tasks Features](../../self-host/storage-api/tasks-projects/features/README.md) profiles have narrow grants. PostgreSQL 18 checked the optional ACLs, workspace-auth passed the profile Settings tests, and a rendered gateway admitted only the checked method/path pairs. Email policy has inspection and withdrawal, never activation or worker access. | Run the linked HTTP fixtures and packaged web checks on the combined image with the actual restricted login. Leave these profiles off on the live pilot until then. |
| Document processing and search | The new non-root parser rendered synthetic DOCX and PPTX as PDFs and passed the ZIP, PDF text, rejection and confinement checks. The older `8a7cd64` DSS image passed the disposable gateway fixture for PDF and DOCX publication, body search without OpenSearch, direct sharing and immediate revocation. This did not test PPTX through DSS. | Build the combined DSS and web source and the matching worker by digest. Apply the forward PPTX receipt migrations after checking the ledger. Repeat the full fixture with PPTX, run the packaged browser check, qualify versioned object access and pass both [worker and CNI checks](drive-objects/worker-qualification.md) before enabling employees. Keep lifecycle activation separate. |
| Mistral and routines | The integration harness image from tree `b71a20ddcaa8` ran as a non-owner against disposable PostgreSQL, Kafka, Dragonfly and Lexical. Each of the three catalog models completed `ExecuteCode`; both its actual tool output and its streamed reply contained the expected calculation. One-shot Deno and model routines both fired on their timers, produced the expected outputs and recorded successful history with no next firing. | Pin the qualified image after publication, provision service credentials, configure the model policy and verify browser delivery through the DSS GraphQL socket. The local fixture checked stored transcripts, not pilot browser delivery. Requalify if the harness inputs change. |

The call worker image from `0ce3a8889ad` passed its five offline tests.
With a generated voice fixture, its direct Voxtral stream emitted two final
transcripts. This did not use a microphone or prove end-to-end caption
delivery through DSS. Test the participating initiator/owner/admin button,
denial for guests and ordinary members, notices and 30-day expiry on the
combined release before enabling capture.

The pilot's existing LiveKit server sustained **32 connected synthetic
participants in one room**. `lk load-test` 2.20.1 published medium-resolution
VP8 and audio from four participants; 28 others subscribed in the `3x3`
layout. Over 45 seconds after connection, the receivers reported all 224
expected track subscriptions, 66.9 Mbit/s total, 0.022% packet loss and zero
subscriber errors. The server roster confirmed 32, not just 32 attempted
joins. The 4, 8, 16 and 24 participant steps also passed. Signaling used an
operator port-forward; media used the pilot relay. Recording and transcription
were off. This measures the media server, not browser admission, 32 active
cameras, concurrent rooms or recorded-call capacity.

The pilot SFU runs on a shared two-vCPU app worker, not the four-vCPU
recording worker. For a separate capacity test, a disposable UpCloud
`CLOUDNATIVE-8xCPU-16GB` VM in `de-fra1` ran Debian 12. It ran LiveKit
1.13.11 on four CPUs and `lk` 2.20.1 on the other
four. Traffic stayed between two network namespaces on that VM. Each
45-second run used medium VP8, audio, a `3x3` layout and five joins per
second. The roster reached the listed size in every run.

| People | Camera and audio publishers | Viewers | Received audio and video tracks | Aggregate receiver Mbit/s |
| ---: | ---: | ---: | ---: | ---: |
| 32 | 4 | 28 | 224 | 68.8 |
| 32 | 8 | 24 | 384 | 117.6 |
| 32 | 16 | 16 | 288 | 88.7 |
| 100 | 4 | 96 | 768 | 214.5 |
| 100 | 16 | 84 | 1512 | 425.5 |
| 100 | 32 | 68 | 1224 | 348.7 |

Viewers received two tracks per visible publisher, up to nine publishers
per viewer. Publishers did not subscribe. Receivers reported zero loss
and zero errors in all six runs. This does not measure a call where
everyone sends and receives, browser rendering, or internet and relay
bandwidth. Leave the pilot ceiling at 32 until the intended topology and
traffic mix pass a sustained test. [Distributed LiveKit](https://docs.livekit.io/transport/self-hosting/distributed/)
places each room on one node; more nodes add capacity for other rooms.

All 956 migrations through `20261201154230` applied to a fresh PostgreSQL 18 database. The recovered
951-migration tree completed root `just prepare_db`. The CRM view's new
entry was generated by SQLx against the migrated database; rerun the full
root prepare on the combined tree for a fresh SQLx cache check. The local
checks in this section are separate from the pilot checks above.

## 1. Decisions that are settled

Do not reopen these; the owner has answered each one.

1. **Use upstream `services/document_storage_service`** (called "storage"
   below) for `/dss` except where an explicit pilot route takes precedence.
   Keep `services/workspace-documents` for private rooms and the routes still
   assigned to it in the rendered gateway. Move callers before retiring those
   routes.
2. **Dependencies:** keep the existing UpCloud Managed PostgreSQL and UpCloud
   Managed Object Storage. Use UpCloud for managed runtime services except
   for the approved mail relay below. Moving these data services into
   Kubernetes is not a cutover step. Use a
   Redis-protocol server (Dragonfly preferred, Valkey as
   fallback); **single-node Apache Kafka in KRaft mode**. Do not use Redpanda.
   No OpenSearch, SQS, SNS, DynamoDB, KMS, FusionAuth or Stripe.
3. **Queues and the one DynamoDB table move to PostgreSQL**, behind the
   existing ports, after basic features work.
4. **Search uses PostgreSQL**, not OpenSearch.
5. **Authentication stays on `services/workspace-auth` (Better Auth).** Team
   administration, invitations and profile settings are added there, not by
   deploying `authentication_service`.
6. **The custom self-hosted Home and Drive pages are removed.** The app uses
   the upstream Home, Drive, Tasks, Projects, Channels and other views.
   Preserve their behavior when replacing a dependency: compare the same
   upstream request and expected data, including ordering and access changes.
7. **Do not hide destinations** whose service is missing. Make them work.
8. **Preserve pilot data during upgrades.** Permission to discard the early
   notes and tasks applied only to the original cutover.
9. **Qualify before deploying to the pilot.** Follow the
   [release guide](../../../../docs/guides/self-hosted-release.md#qualify-and-promote)
   for automated runtime and recovery checks. The owner tests the UI.
10. **Do not start** work listed as deliberately deferred in [`TODO.md`](TODO.md).

## 2. Live state when this was written

Verify each item before relying on it; it may have changed.

- **Branch:** `fully-self-hosted-macro` on the fork (`origin`). Upstream's
  main is merged in. Commit small logical changes and push; no force-push.
- **Namespace `macro-pilot`:** `workspace-gateway` (2), `workspace-auth` (2),
  `workspace-documents` (2, with a `lexical` sidecar), `workspace-livekit` (1).
  `workspace-dragonfly` and `workspace-kafka` each run one private replica.
  Both workers pulled the managed amd64 images by digest. An authorized
  client received Redis PONG and Kafka ApiVersions; an unrelated pod could
  not connect to either Service IP. All three initial Kafka topics had an
  in-sync leader. No gateway routes changed in this deployment.
  `workspace-storage` runs one replica with its own writable application
  login. `workspace-connection-gateway` and `workspace-notification` each
  run one private replica. Employee traffic enters only through the two
  web gateway replicas. Both workers pulled the four Chat release images
  from the private registry by digest.
  The namespace denies all ingress and egress by default
  ([`cluster/isolation.yaml`](cluster/isolation.yaml)); every new pod needs
  explicit policies, including DNS.
- **Release record:** the ConfigMap `pilot-release-overlay` holds the
  installation overlay (`kustomization.yaml`, `default.conf`,
  `edge-ingress.json`, `meeting-network.json`, `auth-smtp.json`). To render:
  copy `infra/k8s/` into an empty directory, write each ConfigMap entry at
  the top of that copy, run `kubectl kustomize`. **Normalise line endings to
  LF** in the copy first if the checkout uses CRLF, or generated ConfigMap
  names change. Always `kubectl diff` before `kubectl apply`, and write the
  changed overlay files back to the ConfigMap afterwards.
- **Images:** pinned by digest from the managed container registry, pulled
  with the `pilot-managed-registry-pull` Secret. `pilot-candidate-images`
  records verified references. Publishing needs a temporary `read,create`
  registry user and the publisher's address on the registry allow list; both
  are created through the provider's registry API and removed afterwards.
  The registry API answers `409` while a previous change settles; retry.
- **Meetings:** enabled through [`direct-media/`](direct-media/). The meeting
  server binds UDP 3478 and TCP 443 and advertises the relay address. A real
  call has not been tested. Calls now run in storage: the release overlay
  must add the `meetings/storage` component after `storage-api`, with
  storage and web images built from the same change. Confirm the overlay's
  `default.conf` sets the gateway's real client address (the web load
  balancer runs in HTTP mode) before opening guest links; storage's per-IP
  limits key on it.
- **Kubernetes API allow list:** set `operator_ipv4` and
  `additional_api_operator_ipv4s` to account for all permanent operators.
  A runner can use a temporary `/32` during a release. Remove only that
  entry afterwards. Do not apply a plan that removes another operator.
- **Sign-in mail:** the external SMTP relay is an accepted dependency for the
  pilot and production. Keep submission restricted to the auth service and the
  configured relay. Do not build or migrate to a private SMTP server. Choosing
  an EU provider for future mail and calendar is separate from sign-in and
  does not enable inbox or calendar sync.
- **Kafka recovery storage:** `macro-pilot-kafka-backup` is a separate versioned
  bucket on the existing recovery object service, not the OpenTofu state bucket
  or an employee file bucket. UpCloud encrypts it at rest. The cutover identity
  is scoped to its backup prefix; issue temporary keys for recovery and revoke
  them after use. `cutover-20261129/restore-manifest.json` identifies the exact
  archive and inventory versions and checksums. The archive was read back and
  its uncompressed SHA-256 verified before import. This backup predates any
  writes after the cutover. Do not give application pods this identity.
- **Database roles:** `pilot_session` (auth database), `pilot_profile`
  (read-only user tables in MacroDB), `pilot_documents` (narrow grants for
  `workspace-documents`, plus `TEMPORARY`), and `pilot_storage_probe` (Drive
  folder reader only; credential in `workspace-storage-probe-db`). The
  preflight confirmed it cannot connect to `workspace_auth`, write project
  rows, create temporary tables or read the profile table. `pilot_storage`
  is the non-owner upstream service login. Both pools use the
  [shared DSS base grants](../../self-host/storage-api/runtime/grants.sql)
  plus the installed data-workflow, channel writer, notification and
  PostgreSQL search grants. The live login has `NOINHERIT` and no role
  memberships. The connection gateway and notification REST service each
  have a separate non-owner login capped at six database connections.
  The database is private; reach it
  only from a pod in the namespace with a matching egress policy.
- **MacroDB migrations:** at `b99c0b9`, the pilot ledger matched all 933
  forward SQLx migrations, including their SHA-384 checksums. None were
  reapplied. At each release, compare the new image's source to the ledger
  again. Review pending migrations and use `sqlx migrate run --source
  crates/macro_db_client/migrations` (sqlx-cli 0.8.6) as the database owner
  if needed. Stop on a failed, unknown or modified migration. Do not replay
  SQL files by hand or change the recorded checksums.

## 3. Cutover checkpoints

These are historical cutover checkpoints. For the later rollout, see the
[combined pilot release](#combined-pilot-release); the cluster's
`pilot-release-overlay` is the source of truth for what is currently installed.

| Area | Implemented | Live gate |
| --- | --- | --- |
| Release 2026-12-01 | DSS `8a7cd64` (upstream merge, PostgreSQL queue with `DSS_QUEUE_BACKEND=postgres` and the one-minute reminder sweep), web `d663165` (Features page, hosted flag values, theme picker fix), auth `d663165` (Features API, team invitation and removal fixes). MacroDB ledger 948: the five Drive lifecycle migrations (guards installed disabled, no lifecycle grants), upstream `suggestion_appearance`, both team migrations, `workspace_feature_flags`, `workspace_queue`. Applied `services/workspace-auth/grants.sql` (`pilot_profile`, `pilot_settings`) and `storage-api/queue/grants.sql` (`pilot_storage`). All topics declared in `macro_event_topics` exist on the broker. | All pods Ready; the web serves `2.5.0+d663165`; signed-out `/dss` and `/auth/workspace/features` return 401, private DSS paths 404; the reminder worker started on PostgreSQL; no Kafka errors after topic creation. Signed-in checks of the Features page, team invitations and removal are pending. The workspace has no team yet: the designated operator creates it in Settings. |
| `/dss` default | Both gateways run [route-all](../../self-host/storage-api/route-all/README.md): DSS answers every `/dss` route no specific location claims, behind the session verifier; `workspace-documents` keeps its editor, media, discussion, folder and task-property routes. `pilot_storage` has read/write on all `public` tables (no TRUNCATE, no `workspace_auth` or `workspace_sync`), including future tables. | Signed-out reads and writes returned 401, private DSS paths 404. Signed-in checks of CRM, saved views, sharing and trash are pending; features whose backing service is absent now return that service's error instead of 404. |
| Better Auth | The [account service](../../../../services/workspace-auth/README.md) supports name/language settings, team settings, first-team bootstrap and direct invitations to existing unbilled teams. | Both pilot replicas run the invitation and session-verifier release with the separate settings role. The private verifier is not public. Designating the enrolled account allowed to create the first team is a separate operator action. It does not create a team or send invitations. Check the private receipt before changing it; never overwrite another designation as part of a release. The owner has since created the pilot's team in Settings. |
| Storage dependencies | The live Kafka broker uses `workspace-kafka-data`, a retained 4 GiB encrypted UpCloud MaxIOPS volume. The old `emptyDir` pod and import helper are gone. | After the [cutover](../../self-host/storage-deps/kafka-durable/README.md#fence-copy-verify-switch), the cluster, node, directory and topic IDs and all ten partition ranges matched the source. No numeric committed consumer offsets were present to compare. One broker endpoint was Ready; the gateway, clients and original network policies were restored. Keep the durable component and claim for subsequent releases. Do not reapply the original `emptyDir` deployment. |
| Upstream DSS and browser | DSS and both web replicas run `9f762ab`. The previous `1aa951b` digests are retained for rollback. | All three pods were Ready on the expected digests at cutover. The public Home, bundle manifest and JavaScript entry matched the release; signed-out GraphQL and Find were denied. The worker-free Drive profile is enabled. Optional copying, permanent deletion and Passwords remain off. |
| MacroDB | SQLx 0.8.6 applied `20261129133037` after verifying all previous entries. All 938 checksums matched. The migration creates the private file version journal but does not enable it or grant either DSS pool access to it. | Recheck the ledger against each release. |
| Chat | The conversation list, channel creation, posting, timeline, in-app notification REST and `/connection-gateway` are routed. The private gateway and notification images are from `1b1f65a`; installation route config is from `846386e`. Both configured DSS pools can read the activity payload required to open the composer. | On a disposable stack, two OTP-authenticated browsers sent and received a message in the packaged UI, then reloaded it. Two gateway instances sharing Dragonfly also passed delivery and member-removal checks. The live pilot uses one connection gateway, not two. Signed-out Chat writes, notification reads and socket upgrades returned 401. |
| Home search and live feeds | The pilot routes [PostgreSQL search](../../../../crates/search_service/SELF_HOST_SEARCH.md), [in-channel Find](../../self-host/storage-api/channel-find/README.md) and [session-bound subscriptions](../../self-host/storage-api/browser-graphql/websocket/README.md). | On disposable data the serving image passed folder pagination after revocation, My Tasks after assignment removal, CRM pagination, Favorites and both live feeds. Both live DSS pools passed the column-grant checks; signed-out unified search and Find returned 401. PDF and Word attachment text are off. |
| Native editors | Both room replicas run `2abddcd` with [private sync and session checks](../../self-host/storage-api/sync/README.md). Supported new or edited native documents enqueue text at their committed revision. Upstream team and file-type link defaults still apply. | Both pods were Ready on the verified image after the `9f762ab` DSS reader cutover. Signed-out Markdown creation and search were denied; the private session verifier was not reachable publicly. No employee records were queried or backfilled. |
| Databases, Forms and CRM | [Employee data workflows](../../self-host/storage-api/data-workflows/README.md) passed signed-in HTTP checks on disposable data for row edits, form submissions, pipelines and company/contact records. Both gateways route the base component plus `crm-pipelines`, `crm-records`, `crm-archive` and `form-sharing`. | Both DSS pools passed the archive column-grant check on the 938-migration primary. Both gateway replicas returned 401 for signed-out archive writes. The serving DSS image passed signed-in Archive and Restore checks on disposable data. Company merge and CRM email-policy routes stay closed. |
| Database sharing and access requests | Both gateways route channel and team sharing, request submission/cancellation, reviewer decisions and direct grants. DSS uses the [private dispatcher](../../self-host/storage-api/data-workflows/README.md#optional-workflow-extensions). The shared outbox was empty before activation. | On disposable data a requester received access after approval; owner and requester each saw the corresponding notification, the old pending notice was withdrawn, and a third user could read neither. Denial, cooldown, cancellation and direct revoke passed. Live, both pools passed the role checks and all five signed-out write routes returned 401. No employee request was made for qualification. |
| Collaborative Forms | Both gateways route [form layout authoring](../../self-host/storage-api/data-workflows/form-layout/README.md) from `873e211`. DSS can publish but cannot read the draft table; the room login can edit drafts but cannot publish. | Two signed-in fixture users edited different fields in the packaged builder and saw each change before reload. Downgrading the editor to View closed their socket and left the published response form readable. Live, the draft, publish and token endpoints returned 401 without a session. No employee form was created or changed for verification. |
| Favorites | The existing browser and DSS use the [runtime grants](../../self-host/storage-api/runtime/grants.sql) for listing, toggling and reordering. No image change was required. | Both live DSS pools have the `f057b6c` Favorites grant. A signed-out list returned 401. The [signed-in fixture](../../self-host/storage-api/data-workflows/check_favorites.py) verified order after a fresh read, removal, separate users' lists and denial for a private database. No employee favorites were read or changed during release checks. |
| Passwords | The [optional OpenBao profile](../../self-host/storage-api/passwords/README.md) was tested with disposable data. The pilot image check ran `bao version` only. | [Deferred](TODO.md). No live vault or volume. Leave the employee route and browser flag off. No provisioning or recovery setup is pending. |
| File processing and cleanup | The [file processor](../../self-host/storage-api/drive-files/processing/README.md), permanent deletion and folder copying have separate opt-ins. [Permanent deletion](../../self-host/storage-api/file-lifecycle/README.md) requires a trashed file, exact object versions and active discussion and attachment guards. [Mixed folder copy](../../self-host/storage-api/file-lifecycle/README.md#include-one-plain-markdown-note) admits one plain Markdown note alongside supported files. | **Off for employees.** On disposable data, signed-in Duplicate with DSS `9f762ab` and room service `2abddcd` copied a nested folder with a PDF, a PNG and a plain note. A second user could read the three originals but none of the copies. The copied note kept the committed text without the source authors or edit history. In a separate test, the owner permanently deleted a trashed PDF; the worker removed its recorded version and left a newer version at the same key intact. Neither test used the pilot bucket or granted DSS direct reads of room checkpoints. |
| Drive files | PDF and raster uploads are live without a converter. DSS uses the [dedicated versioned bucket and restricted login](drive-objects/) on the private object endpoint. New DOCX conversion and attachment indexing remain off. | On the real store, synthetic objects passed checksum upload, range read and exact-version deletion while preserving newer bytes. Anonymous reads, listing, unversioned deletes and out-of-scope access were denied. Both web replicas and DSS were Ready; signed-out reserve, upload and PDF reads returned 401. The signed-in picker and viewer checks used disposable data, not employee files. |
| Word, ZIP and PDF text processing | The complete processor is staged in the private registry at `sha256:36a588223ebaad21ecfdd9787f201d781cd1e684478a7d825689f21384f3c997`. Use the [processing probe](drive-objects/README.md#qualify-a-conversion-worker), not the old Word-only image or an HTTP health check. | Both Ready pilot workers pulled the complete image, but neither probe could start: the container runtime could not find `workspace-drive-preview.json`. Neither worker is labelled for the parser, the app node group has no configured SSH keys, and there is no installed `RuntimeClass`. The probes were removed. No parser routes, indexing grants or extra S3 access were enabled. |

**The parser can start on a private machine without operator SSH.** A
disposable UpCloud VM installed the [verified runtime at first boot](drive-objects/README.md#gvisor-runtime-qualification).
The complete worker passed all seven Word, ZIP, PDF text and confinement
fixtures through containerd. A UKS pod verified the VM's TLS certificate,
observed the success receipt and exited zero. Neither the VM nor the
verifier had application credentials. The VM, both disks and verifier
were removed; the original locked infrastructure plan reported no changes.
This was a standalone VM, not a managed UKS worker or an employee rollout.
Managed node groups in provider 5.49.1 do not accept first-boot data.

**In-channel Find is live.** Both workers pulled the `9f762ab` DSS
and browser images by digest. On the serving 938-migration schema, two fixture
users verified exact counts, reply navigation and denial after leaving a
channel. Chromium also passed OTP sign-in, Find button navigation to both a
root and a reply, and the distinction between a true zero and an unavailable
search. Both DSS pools can read the [call-status columns](../../self-host/connections/channel-writer-grants.sql)
and `workspace_sync.rooms (document_id, head)`, but not room checkpoints or
deltas. The cutover required no new migrations. It did not enable folder
duplication or file cleanup. Live verification did not query employee content.

For copying and permanent deletion, use the [Drive lifecycle release sequence](drive-lifecycle/README.md#migrations-and-activation).
Folder-only copy was tested against the recorded 938-migration schema and needs no
new object permission. The combined release expects five more migrations, for 943
in the pinned source. Compare the live ledger before applying anything. Receipt
capture does not enable deletion, and neither step enables attachment search.

**Two more workflows passed without a Drive bucket.** On disposable databases
with the same 938 migrations, `9f762ab` ran in-channel Find and
[`folders_only` duplication](../../self-host/storage-api/file-lifecycle/README.md#duplicate-a-folder-only-tree)
together. The owner copied a four-folder tree. A peer with Edit on the source
could neither duplicate it nor open the copy. A live or trashed PDF filed in
the tree, or a legacy file, rejected the entire copy without leaving new rows.
This does not qualify copying file bytes without the versioned bucket.

With DSS `9f762ab` and room service `2abddcd`, two fixture sessions used the
public editor endpoints and WebSockets to save and reopen a spreadsheet,
Canvas and Markdown note. Search returned the committed text and excluded
hidden spreadsheet and Canvas fields. Revocation removed the hit, denied a
new editor token and closed the existing socket. These are service checks,
not browser UI or employee data checks. The head-checking DSS reader was
deployed first, followed by the room writers. No backfill was run on the
pilot. An [operator command](../../self-host/storage-api/sync/README.md#optional-backfill-for-older-spreadsheets-and-canvas)
can enqueue old spreadsheets and Canvas without reading payloads. The
native folder-copy switch remains off.

**Drive is in the original pilot state.** After lock recovery, two full locked
plans proposed only the Drive bucket, restricted user, policy and attachment.
Applying the second saved plan advanced the same state from serial 15 to 16;
the following locked plan reported no changes. No import, second state or
pre-plan lock purge is required. Keep `enable_drive_object_storage=true` in
future pilot inputs. If locking fails again, distinguish a signing failure or
a readable orphaned lock from the earlier 412/404 before choosing a
[recovery action](drive-objects/README.md#if-the-pilot-state-lock-fails).

### Browser workflows outside the earlier release checks

These notes describe the checkpoints above, before the combined release.
For current limitations, see the [pilot gap list](TODO.md).

- **Tasks > New project** creates an initiative, not a Drive folder. The
  [opt-in profile](../../self-host/storage-api/tasks-projects/README.md) needs
  a rebuilt DSS. Verify creation, cold reopen, sharing and revocation with
  the restricted login for initiatives and both saved-view kinds. Project
  descriptions have a [separate room opt-in](../../self-host/storage-api/tasks-projects/descriptions/README.md);
  it is not enabled on the live pilot.
- **Chat > Copy invite link** can create a code. The recorded release
  refused upstream's GET with 401 because Chromium omitted `Origin`. The
  [gateway](../../self-host/connections/README.md) now admits that
  same-origin GET through the read verifier; DSS, the SDK and the web client
  stay on upstream's GET. Only the gateway config needs releasing. Message
  delivery does not test link creation.
- **Team settings** has a [candidate for invitation auto-join and member
  removal](../../../../services/workspace-auth/README.md). Check the live
  migration ledger before installing the two team migrations and granting
  the settings writer access to the removal function. Verify an accepted
  invitation actually adds the member, and removal revokes that team's
  channel access. Profile pictures need the
  [static file component](../../self-host/static-files/README.md) and the
  matching `workspace-auth` release.
- **Forms and CRM** support [company Archive and
  Restore](../../self-host/storage-api/data-workflows/README.md#company-archive-and-restore)
  for admins and owners. Restoring a company makes all its contacts visible
  again without restarting email sync. Company merge stays closed. Live
  Forms still require sign-in; the public form opt-in is a candidate only.
  CSV export does not include attachment contents.

In a disposable workspace the release binary and gateway handled real
Better Auth sessions. The owner created and renamed a folder. A nested
folder inherited its parent's sharing. A second user could not edit an
unshared folder. `WorkFeed` returned known folders in order; revoking a
grant removed the folder from the reader's feed. The gateway rejected the
access cookie after logout. The tests used a fixture inbox and a Kafka test
broker, not pilot credentials. Desktop Home's filtered search returned 501
on the PostgreSQL adapter. Do not substitute an unfiltered list or change
the shared UI to make that request pass. On `54588e3`,
the [disposable Home and Drive check](../../self-host/storage-api/qualification/README.md)
passed for filtered search, both live feeds, and immediate revocation of
direct, channel and team folder access. The pilot now runs this image.

## 4. Facts about the upstream service that shape the work

Verified by reading the code; file references are starting points.

- **Keep `ENVIRONMENT=prod` for employees.** Local mode is not a private
  production profile: it selects a different login cookie, permits HTTP
  webhook destinations and changes feature checks. With the original
  storage binary the production Kafka client requires IAM SASL, and
  OpenSearch is mandatory. Do not cut over until the private broker and
  search configurations work without changing authentication. Use
  `MACRO_SECRETS_DIRECTORY` for secret references; override service URLs
  rather than depending on hosted defaults (`crates/macro_service_urls`).
- **Tokens line up.** Upstream validates HS256 from the `macro-access-token`
  cookie with `JWT_SECRET_KEY`, `AUDIENCE` and `ISSUER`
  (`crates/macro_auth/src/middleware/decode_jwt.rs`). `workspace-auth`
  issues that token (`services/workspace-auth/auth.mjs`). Set
  `JWT_SECRET_KEY` to the existing `WORKSPACE_JWT_SECRET`, `AUDIENCE` to
  `WORKSPACE_JWT_AUDIENCE`, `ISSUER` to the workspace origin.
  `MACRO_API_TOKEN_ISSUER` and `MACRO_API_TOKEN_PUBLIC_KEY` are also read at
  startup and need syntactically valid values (an RSA public key in PEM).
  This match was exercised with real Better Auth sessions in the disposable
  workspace. Keep private keys and employee sessions out of release checks.
- **Redis:** required at startup (`server.rs`, the log-stream consumer).
  Uses streams with consumer groups, Lua (`EVAL`, including `TIME`) and plain
  counters; no RedisJSON or RediSearch. Dragonfly is untested against it.
- **Kafka:** required at startup. Three ungrouped consumers fetch topic
  metadata synchronously, so the broker must be reachable and the topics
  must exist (enable topic auto-creation or create them; names are in
  `crates/macro_event_broker` and `tooling/xtask/crates/xtask_local/src/local/resources.rs`).
  Kafka carries all live Soup updates, activity and notification
  subscriptions, and search-index events. CRUD commits without it.
- **OpenSearch:** used only by the two `/search` routes
  (`services/document_storage_service/src/api.rs`, `api/context.rs`
  `SearchHandlerState`). Indexing is a separate service and is not deployed.
- **AWS clients** are constructed at startup without network calls. Set
  dummy static credentials, a region, `AWS_EC2_METADATA_DISABLED=true`, and
  `AWS_ENDPOINT_URL_S3` to the object storage endpoint. With that variable
  set, downloads use S3 presigned URLs and the CloudFront signer values are
  unused but still required. Point the generic `AWS_ENDPOINT_URL` at a closed
  local port so SQS, SNS and DynamoDB calls fail fast instead of leaving the
  namespace.
- **SQS** is used for notifications, reminders, calendar reminders, webhooks,
  document purge and search events. In-process workers poll at startup:
  reminder dispatch, calendar reminder dispatch, a webhook worker, and the
  delete-document worker (Cargo feature `delete_document_worker`).
  `DSS_SQS_CONSUMERS_ENABLED=false` keeps them off; `DSS_QUEUE_BACKEND=postgres`
  moves those four queues to MacroDB (step 8.2).
- **DynamoDB:** only `BULK_UPLOAD_REQUESTS_TABLE`, for folder zip uploads,
  behind `BulkUploadRequestPort` (`crates/projects/src/domain/ports.rs`).
- **Document content** lives in `services/sync-service`, a Cloudflare
  Worker. Storage calls its HTTP API with `SYNC_SERVICE_AUTH_KEY`:
  `/document/{id}/initialize|exists|raw|metadata|copy|delete|wakeup` and
  `/surface/*` (`crates/sync_service_client`). It proxies browser sockets at
  `/sync/ws` to `{base}/document/{id}/connect?token=`
  (`crates/sync_router`); the base must be a bare origin. The override is
  `OVERRIDE_SYNC_SERVICE_URL`. Markdown seeding calls `lexical-service`
  (`crates/documents/src/outbound/markdown_init.rs`).
  In the pilot, `workspace-documents` stores rooms in PostgreSQL and serves
  those seven document management operations on its [private listener](../../../../services/workspace-documents/src/internal_sync.rs).
  The browser connects to the session-bound `/sync/document/{id}/connect`
  route; neither the internal listener nor `/sync/ws` is public.
- **Live pushes for channels, time tracking, saved views and calls** go over
  HTTP to `connection_gateway`, which needs Redis pub/sub and a DynamoDB
  connection table (`services/connection_gateway/src/config.rs`).
- **Required settings:** `services/document_storage_service/src/config.rs`.
  Third-party keys (PostHog, OpenAI, Cohere, GitHub app, cal.com, Meta, AI
  allowances) are mandatory but accept placeholders;
  `CAL_EVENT_TYPE_CONTENT_NAMES_KEY` must be valid JSON such as `{}`.
  `tooling/xtask/crates/xtask_local/src/local/local_env.rs` shows a complete
  set of stub values that the local stack boots with.

## 5. Steps, in order

Each step ends with something observable. Commit after each.

### Step 1. Build and publish images

1. Build `storage.Dockerfile` from the repository root. Fix it until it
   produces an image.
2. Build a small migration image or run sqlx-cli from a pod: it needs
   `sqlx-cli` 0.8.6 and `crates/macro_db_client/migrations`.
3. Mirror by digest into the managed registry: Dragonfly, `apache/kafka`
   (the version in `docker/docker-compose-databases.yml`), and the two
   images above. Record references in `pilot-candidate-images`.

Done when a worker pod pulls each reference with `imagePullPolicy: Always`.

### Step 2. Database

1. Check the migration ledger against the release first (section 2).
2. Start upstream storage with a dedicated application login and a bounded
   connection limit. Apply the [runtime grants](../../self-host/storage-api/runtime/grants.sql)
   for the upstream workflows being deployed. The optional
   [`storage-probe-grants.sql`](storage-probe-grants.sql) is only for a
   read-only diagnostic; do not make it a separate installation phase.
   Storage starts background workers before it accepts traffic. When adding
   writes, grant the tables and sequences for the workflow and exercise
   its denied case. Do not grant access to the Better Auth database.
   Keep grants narrow in the base profile. The installed
   [route-all component](../../self-host/storage-api/route-all/README.md#database-access)
   uses a broad compatibility grant on existing application objects. Before
   future migrations, remove the [old default grants](../../self-host/upgrade/README.md#public-runtime-grants)
   and give each required new object to its service by name. No runtime
   role should own objects or create in `public`.
3. Keep `sslmode=verify-full` with the mounted CA, as the other roles do.

Done when the read-only role connects from a pod over verified TLS, can
read the selected data and cannot write. Once document writes are enabled,
[`check-document-writer.sql`](../../self-host/web/check-document-writer.sql)
passes for it.

### Step 3. Dragonfly and Kafka manifests

Use the [storage dependencies layer](../../self-host/storage-deps/README.md).
It does not create a namespace, a worker or a persistent volume.

- **Dragonfly:** one replica, memory limit, no persistence, a Service, and a
  NetworkPolicy admitting only storage (and later `connection_gateway`).
- **Kafka:** one KRaft node, heap capped near 384 MiB, topic auto-creation
  on, replication factors 1, a Service, a NetworkPolicy admitting only
  storage. Start with `emptyDir`; a restart then loses undelivered events
  and offsets, which is acceptable for the pilot. Note this in the README.
- Both run non-root with a read-only root filesystem where the image allows
  it, and set resource requests. The cluster has two workers with 2 vCPU and
  about 3.7 GiB allocatable each; check free memory before applying and
  report if a larger plan is needed. Adding nodes costs money: ask first.

Done when both are Ready and a test pod labelled like storage can reach
them while an unlabelled pod cannot.

### Step 4. Storage deployment

1. Keep the candidate private, with **no gateway ingress**. Allow egress
   only to Dragonfly, Kafka, DNS and the managed database for this reader.
   Do not open object storage, sync, Lexical or LiveKit for the reader check.
2. Create the Secret `workspace-storage-config` on the cluster, never in Git:
   use the runtime component's DB Secret for normal use, the existing
   employee JWT verifier, and independent internal keys. Only an explicitly
   read-only diagnostic uses the probe login for both DSNs. Point unused providers
   at closed endpoints. Do not supply working object or meeting credentials
   to a shadow deployment. Add scoped object credentials and egress only
   when explicitly qualifying upload and download.
3. Start one replica. Read the logs and resolve each startup failure. For
   each, prefer configuration; change code only when a dependency is
   contacted at startup and the decision in section 1 removes it.

Done when the actual `DriveFolders` operation (`user.folders`) returns the
expected accessible folder and excludes an unshared folder with no GraphQL
errors, using the cookie issued by Better Auth. Repeat without a session
and confirm no folder data is returned. A 200 response, schema introspection
or `/health` alone does not exercise the database or authorization.

### Step 5. Route the gateway and ship the upstream screens

1. Save the previous release overlay and image digests outside the cluster.
   In [`../../self-host/web/default.conf`](../../self-host/web/default.conf)
   and the overlay's copy, move only reviewed public routes whose read,
   write and denial cases passed. Never proxy all `/dss/` routes to the
   candidate: private/versioned routes and service-only headers are not
   public APIs. Keep the current writers, sync, auth and calls on their
   working paths until replacements pass. Preserve WebSocket upgrades for
   the Soup subscription path.
2. Web app (`apps/web`, Vite `MODE=selfhost`): remove the self-hosted
   overrides so the upstream views render:
   - `features/home/home-view.tsx` (the `WorkspaceNotes` branch),
   - `features/drive-view/drive-view.tsx` and `folder-compose-view.tsx`,
   - then delete `features/home/components/Workspace*.tsx`, their queries
     and tests, once nothing imports them.
   Keep the self-hosted login, logout, analytics-off and same-origin service
   URLs (`lib/core/constant/servers.ts`). The meeting views already use
   storage's call routes (`meetings/storage`).
3. Check the two changes the fork made to shared code: the multi-day label in
   `features/calendar/components/agenda/AgendaEventRow.tsx`, and the
   preconnect tag moved into `vite.base.ts`. Restore upstream behaviour if
   the hosted build differs.
4. Build with `MODE=selfhost bun run --cwd apps/web build` on Linux, package
   with [`../../self-host/web/Dockerfile`](../../self-host/web/Dockerfile),
   publish and roll out.
5. Update `docs/agent-guide/` (home, files, navigation), `apps/web/AGENTS.md`
   and `capabilities.md`: remove every description of the private Home.

Done when the owner can open Home, Drive, Tasks and Projects and lists load
without 404s. List the requests that still fail (browser network panel or
gateway access log) and classify each by owning service; that list drives
steps 6 to 9.

If a cutover fails, restore the previous gateway config and web digest
from that release, wait for the gateway rollout, and check login and a
signed-in document read before recording the rollback. Scale only the
candidate to zero. Retiring a candidate also requires disabling its
database login, closing its sessions and removing its dedicated grants,
credentials and Secrets. Reverting a manifest does not revoke a database grant.

### Step 6. Document content

The original cutover is implemented. For the next release use the
[native editor runbook](../../self-host/storage-api/sync/README.md) and
the [live checkpoints](#3-cutover-checkpoints), not the original plan to
build a room listener. Canvas and spreadsheets are native document rooms,
not generic `/surface/*` routes. The room service still handles browser
permission tokens, sockets and other public workflows; don't remove a
handler without checking which deployment the gateway routes to it.

### Step 7. Live updates and channels

1. Confirm Soup subscriptions deliver changes through Kafka: edit an item in
   one browser, see the list change in another.
2. Deploy `services/connection_gateway` for channel pushes, presence and
   typing. Replace its DynamoDB connection registry with a PostgreSQL or
   Redis implementation behind its existing port; read
   `services/connection_gateway/AGENTS.md` first.
3. Route `/connection-gateway` in the gateway with WebSocket upgrades.

Done when two users exchange channel messages live and see typing.

### Step 8. PostgreSQL replacements

In this order, each behind the existing trait:

1. **Search:** set `DSS_SEARCH_BACKEND=postgres` for the DSS document-title
   slice. It uses live direct, team, channel and inherited grants and the
   existing `/search` and `/search/simple` responses. No `OPENSEARCH_*`
   settings are needed in that mode. See the [PostgreSQL search
   contract](../../../../crates/search_service/AGENTS.md#postgresql-mode) for supported
   requests and pagination. This does not port document body indexing or
   other entity types. The private body projection in `workspace-documents`
   depends on its sync writer. Design and measure an indexed content adapter
   before enabling a broader search scope. Before rollout, verify a title
   search with two authenticated accounts, then revoke a grant and repeat.
2. **Queues:** implemented, not yet live. The
   [queue component](../../self-host/storage-api/queue/README.md) sets
   `DSS_QUEUE_BACKEND=postgres`: reminder dispatch, calendar reminder
   dispatch, webhook events and document deletes use `workspace_queue` in
   MacroDB ([`pg_queue`](../../../../crates/pg_queue/AGENTS.md)), and DSS
   schedules the minutely sweeps. The reminder, calendar reminder and
   webhook workers then run with `DSS_SQS_CONSUMERS_ENABLED=false`. The
   delete document worker does not: hosted permanent deletion stays off
   while in-app notifications and the private Drive backends are on, and
   the pilot's cleanup path is the private file lifecycle. Queues that DSS
   only produces (notifications, search events, contacts, mail) still
   target SQS; their consumers are other services.
3. **Bulk upload table:** a PostgreSQL `BulkUploadRequestPort`.
4. **Notifications:** in-app delivery is already folded into storage
   (`DSS_IN_APP_NOTIFICATIONS_ENABLED`) and needs no queue. Mail and mobile
   push would need `notification_service`'s ingress and egress workers on
   PostgreSQL `NotificationIngressQueue`/`NotificationQueue` adapters, plus
   SMTP and push providers in place of SES and SNS; read the service first.

### Step 9. Team, invitations and profile in Better Auth

Add to `services/workspace-auth` the routes the web app calls under
`/auth/team`, `/auth/user/*` and `/auth/permissions`. The upstream handlers
are in `services/authentication_service/src/api/`; reuse the `teams` crate's
SQL shapes and MacroDB tables rather than inventing storage. Team, name,
language, directory and profile picture routes are in place (see the
service README). Known 404s today: `/auth/system-status`,
`/auth/link/github/status`, and the SDK-only
`/auth/user/profile_picture/file`. Invitations send mail
through the existing SMTP relay. `pilot_profile` is read-only; add a
separate role with the specific writes these routes need. Keep sign-in
invite-only.

### Step 10. Remaining product areas

After steps 4 to 9, work through what still fails, in this order:
Databases and Forms, CRM (email ingestion stays off), spreadsheets and
canvas (`/surface/*`), then Office and PDF preview and
conversion (`convert_service`, `document_text_extractor`, the upload
finalizer; the largest of these).

### Step 11. Clean up

- Remove `turn-certificate/` if no site needs it, or keep it documented as
  the path for networks that only pass TLS on 443.
- Update the README's install order, `capabilities.md`, and delete this file
  once its steps are done or moved to tickets.
- Reconcile OpenTofu state: `tofu plan` must report no unexpected changes.

## 6. Rules for this work

- Never print or commit secrets. Create them on the cluster from the
  runner's secret settings or generate them in place.
- Every deploy: render, `kubectl diff`, apply, wait for rollout, read logs,
  update `pilot-release-overlay`.
- Spending: adding nodes, load balancers or managed services changes the
  monthly cost. Report the amount and wait for approval.
- Report failures as they are. A reachable page is not a working feature;
  say which requests succeed.
- Privacy: commits, comments and docs describe only the code. No people,
  company or domain names.
