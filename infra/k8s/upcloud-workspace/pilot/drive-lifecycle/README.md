# Pilot Drive lifecycle release

This is an operator runbook for a separately authorized release. It does not
enable anything. Keep the worker-free `drive-files/browser` profile, the
checked GraphQL POST and the existing private sync listener. No web build,
gateway route, parser, new bucket, or new service is needed for copying or
exact-version deletion.

## What the record establishes

An earlier [pilot snapshot](../HANDOFF.md#3-cutover-checkpoints) records DSS and web
at `9f762ab`, both room replicas at `2abddcd`, and 938 successful migrations
through `20261129133037`. Copying, receipt capture, permanent deletion and
binary text search were off. The recorded pilot object probe proved synthetic
upload, range read and exact-version deletion with newer bytes preserved. It
did not qualify versioned GET or conditional copy PUT and marker recovery on
the pilot store.

| Disposable evidence | What it does not prove |
| --- | --- |
| On 938 migrations, `9f762ab` copied a four-folder tree with `folders_only`. An editor could not duplicate the owner's tree or open its copy. Filed live and trashed PDFs and a legacy file each blocked the whole copy. | It did not copy bytes or use the Drive bucket. |
| `9f762ab` with `2abddcd` copied a nested PDF, PNG and plain Markdown note. A second user could read the originals, not the copies. The new note retained the committed text without the source history. | The check used a disposable store, not the pilot's storage identity or bucket. |
| An owner permanently deleted a synthetic trashed PDF. The worker erased the recorded version and preserved a newer version at the same key. | It did not exercise pilot deletion admission, touch an employee file, or qualify recovery. |

The later 948-migration release record already includes all five lifecycle
migrations below and keeps the guards and grants off. These are recorded
results, not a new read of cluster state. Confirm the
actual saved overlay, serving digests, ledger and effective grants before
using the sequence below. For a settings-only release, keep the verified
serving DSS, web and room digests. Do not substitute a candidate image or
restore the old `1aa951b` overlay to turn off a mode.

## Migrations and activation

The least-change release for folder-only copying uses the serving image and
recorded 938-schema qualification: apply the folder lookup grants and select
`folders_only`. It needs neither the journal nor any new S3 permission.

For the combined lifecycle release, run the normal forward migration set
before granting journal or ticket access. The 938-version set at `1aa951b` is a
byte-identical subset of the 943-version set in the `9f762ab` source. These
are the five lifecycle files after that historical snapshot. Do not expect
them to be pending on a ledger that already records the 948-version release:

| Migration | Purpose |
| --- | --- |
| `20261129141432_skip_empty_attachment_release_transition.sql` | Allows a document cascade with no mail links without granting DSS mail-queue writes. |
| `20261129142124_add_private_drive_reference_guards.sql` | Installs the discussion and attachment guards disabled. |
| `20261129142633_create_private_drive_copy_objects.sql` | Journals unpublished binary destinations for staging cleanup. |
| `20261129142820_create_private_drive_search_text.sql` | Adds projection schema only. Do not apply search grants or enable search for this release. |
| `20261129155954_create_private_native_folder_copy_tickets.sql` | Adds expiring native copy tickets and the private install function. |

Use `sqlx-cli` 0.8.6 and the migration directory from the pinned release
source, with LF line endings. Configure verified TLS and the owner
connection out of band for both `psql` and SQLx. Confirm both target the
intended primary MacroDB, not Better Auth or a replica. For example:

```sh
migrations=crates/macro_db_client/migrations
psql -X -v ON_ERROR_STOP=1 -c \
  "SELECT current_database(), pg_is_in_recovery(), 'public._sqlx_migrations'::regclass"
sqlx migrate run --dry-run --source "$migrations"
```

Stop if the ledger is missing or the dry run detects a failed, unknown or
checksum-mismatched version. Compare the reported pending set with the exact
reviewed delta. A settings-only activation does not require the separate
PPTX candidate or its two receipt migrations. A future paired image rollout
must use its own exact ledger comparison.
Only after approval run `sqlx migrate run --source "$migrations"` and repeat
the same dry run. It must succeed with nothing pending. Do not patch SQLx
history, use `--ignore-missing`, or replay individual SQL files.

Apply only the next approved step below. Grant files are relative to
[`self-host/storage-api`](../../../self-host/storage-api/). They run as the
MacroDB owner with `psql -X -v storage_role=ROLE -f FILE`. Use the existing
dedicated non-owner DSS role, not the probe or an owner role. In the recorded
pilot the two pools use the same login. Verify the actual two DSNs and keep
their effective rights aligned. Keep `runtime/grants.sql`, `sync/grants.sql`
and `drive-files/grants.sql` in place, along with the live search grants
(`SELECT (document_id, head)` on `workspace_sync.rooms`, no payload access).

1. **Folder-only copy.** Apply
   [`folder-copy-grants.sql`](../../../self-host/storage-api/file-lifecycle/folder-copy-grants.sql).
   Set `DSS_PRIVATE_FOLDER_DUPLICATION=folders_only`. Keep cleanup disabled if
   this is the only step. This admits no filed files.
2. **Record versions without admitting deletes.** In a quiet window apply
   [`file-deletion-grants.sql`](../../../self-host/storage-api/file-lifecycle/file-deletion-grants.sql)
   after the base grants. Verify the journal migration `20261129133037` is
   in the ledger. The grant file also enables both reference guards
   in one transaction, with a short lock timeout on the two comms tables.
   The guards reject new references to missing or trashed documents even in
   `drain`. Set `DSS_PRIVATE_FILE_CLEANUP=drain` and wait for every DSS replica
   to serve that setting before either binary copy or deletion admission.
3. **Binary copy, with one plain note if approved.** Apply
   [`binary-copy-grants.sql`](../../../self-host/storage-api/file-lifecycle/binary-copy-grants.sql)
   after the two grant files above. On the existing pilot root keep
   `enable_drive_object_storage=true`. Separately review a full locked
   OpenTofu plan with `enable_drive_object_version_reads=true`. Accept only
   an in-place update of the existing Drive policy to add `s3:GetObjectVersion`
   on `macro|*/*/*` in the same bucket. Do not add listing or unversioned
   delete, replace a resource, or change egress, bucket, endpoint or keys.
   The [existing object fixture](../tests/test_drive_object_store.py) covers
   versioned GET, conditional PUT, the recovery marker and exact-version
   deletion on disposable RustFS. Qualify that contract against the target
   provider on authorized disposable data before admitting binary copies.
   Set `DSS_PRIVATE_FOLDER_DUPLICATION=binary` if no native copy is needed.

   For mixed copy, keep the existing room writer grants
   ([`web/documents-grants.sql`](../../../self-host/web/documents-grants.sql))
   and apply
   [`native-copy-grants.sql`](../../../self-host/storage-api/file-lifecycle/native-copy-grants.sql)
   with both `-v storage_role=ROLE` and `-v documents_role=ROOM_ROLE`.
   Only the room login stages and expires tickets. DSS gets only Execute on
   the install function, not ticket seeds, room checkpoints or deltas. Roll
   all `workspace-documents` replicas with `WORKSPACE_NATIVE_FOLDER_COPY_ENABLED=true`
   before setting `DSS_PRIVATE_FOLDER_DUPLICATION=binary_and_markdown`.
   Keep `OVERRIDE_SYNC_SERVICE_URL=http://workspace-sync:8081`, the existing
   shared `DOCUMENT_PERMISSION_JWT`, and the same `SYNC_SERVICE_AUTH_KEY`
   (the mounted filename in DSS, the key value in the room process). Do not
   publish the staging endpoint.
4. **Permanent deletion is a separate, irreversible decision.** It needs
   step 2, not step 3, a parser or `GetObjectVersion`. Keep it in `drain`
   without explicit approval for employee deletion. After the disposable
   checks below and the read-only `deletion-guards` check, set
   `DSS_PRIVATE_FILE_CLEANUP=postgres` only for the approved release.
   Change this setting alone. Keep the folder and room settings unchanged.
   Keep `DSS_PRIVATE_PDF_READS=true` and the serving upload/read profile. A
   successful mutation removes eligible trashed metadata and commits a cleanup
   job. It does not mean the worker has erased the recorded versions yet.
   Rolling configuration back cannot undo a committed deletion. No restore
   rehearsal is implied by these checks.

## Render and verify each settings change

Start with a private copy of the last applied `pilot-release-overlay` and
its matching `infra/k8s/` files. Save that input outside the cluster. Edit
only the lifecycle environment entries in inline strategic-merge `patches:`
on the root kustomization so the release record can reconstruct the render.
For example, the two entries below show DSS in folder-only and receipt
capture mode, and the room switch off. Patch the room separately when
changing its setting. `off` for the folder mode means **omit the variable**;
it is not a value DSS accepts.

```yaml
patches:
  - patch: |-
      apiVersion: apps/v1
      kind: Deployment
      metadata: {name: workspace-storage}
      spec:
        template:
          spec:
            containers:
              - name: api
                env:
                  - {name: DSS_PRIVATE_FOLDER_DUPLICATION, value: folders_only}
                  - {name: DSS_PRIVATE_FILE_CLEANUP, value: drain}
  - patch: |-
      apiVersion: apps/v1
      kind: Deployment
      metadata: {name: workspace-documents}
      spec:
        template:
          spec:
            containers:
              - name: api
                env:
                  - {name: WORKSPACE_NATIVE_FOLDER_COPY_ENABLED, value: "false"}
```

Keep the switches out of Secrets. The room Deployment already uses `envFrom`
for credentials; use an explicit `"false"` to turn staging back off.
Retain `ENVIRONMENT=prod`, the production images without `local_auth`, and
`DSS_SQS_CONSUMERS_ENABLED=false`. Keep converter, Drive text and search opt-ins
off. Render both copies locally and check the intended change with Python 3
and PyYAML (example for the values above):

```sh
kubectl kustomize "$before_overlay" > "$scratch/before.yaml"
kubectl kustomize "$candidate_overlay" > "$scratch/after.yaml"
python3 infra/k8s/upcloud-workspace/pilot/drive-lifecycle/check_overlay.py \
  "$scratch/before.yaml" "$scratch/after.yaml" \
  --folder folders_only --cleanup drain --room off
```

This check rejects unrelated manifest or image changes, blocks skipping the
drain settings, and refuses to open deletion while changing copy settings.
It cannot verify grants, a completed rollout,
an empty journal or the contents of a Secret. Before an approved apply run
the pilot's `kubectl diff`. Afterward verify every changed Deployment is
Ready on the expected digest and settings, and all old pods have stopped.
Check for worker errors, verify signed-out GraphQL is still denied, and
record the applied inputs in `pilot-release-overlay`. Save it as the
baseline for the next step.

Reuse the [disposable lifecycle acceptance checks](../../../self-host/storage-api/file-lifecycle/README.md#qualify-on-disposable-data)
with the exact planned settings, role files, images and schema. Exercise the
real checked [`duplicateEntities` and `deleteEntitiesPermanently` operations](../../../../../apps/web/src/lib/service-clients/service-storage/graphql/entity-mutations.graphql):
confirm owner success, peer denial, an unreadable copy for a source viewer,
and no partial tree on rejection. For deletion, distinguish metadata removal
from eventual exact-version erasure and prove the other version survives.
Do not substitute healthy pods for a signed-in result. Use fixtures only,
never employee content or the employee bucket for destructive verification.

## Stop admission before stopping workers

For each approved rollback, validate the render as above. Wait for all old
admitting pods and their in-flight mutations to stop **before** checking
the corresponding drain. Run the read-only check on the primary with an
existing operator login that can inspect the journals. Do not grant DSS
ticket-table reads to run it. For example:

```sh
lifecycle=infra/k8s/self-host/storage-api/file-lifecycle
psql -X -v check=deletion-drained -f "$lifecycle/check_release.sql"
```

| Stop | Keep running first | Require before further removal |
| --- | --- | --- |
| Permanent deletion | Set `DSS_PRIVATE_FILE_CLEANUP=drain`. | `check=deletion-drained` must pass before removing the worker or its privileges. Keep `drain` for receipt capture or whenever binary copy or its drain is active. Do not disable either reference guard until all delete-admitting replicas have stopped. |
| Binary (and mixed) copy | Set `DSS_PRIVATE_FOLDER_DUPLICATION=binary_drain`, which still admits folder-only copies. Keep the same store, permissions and file cleanup mode. | `check=binary-drained` must pass before changing to `folders_only` or unsetting the flag. Do not withdraw version reads until draining is done and no other feature needs them. |
| Only mixed copy | Set DSS back to `binary`, or `binary_drain` to stop both. Leave native staging and expiry on for now. | `check=native-drained` must pass before rolling the room service with `WORKSPACE_NATIVE_FOLDER_COPY_ENABLED=false` or withdrawing its copy grants. This also applies when stopping both copy modes. |
| Folder-only copy | Unset `DSS_PRIVATE_FOLDER_DUPLICATION`. | There is no folder-only cleanup journal. |

The drain checks block on all outstanding rows, including active leases,
future-due work, and rows tied to an old store. A not-yet-identified staging
version is still outstanding. Do not delete journal rows, guess a version,
or erase a prefix to make a gate pass. If blocked, retain the compatible
workers, bucket and exact-version access and reconcile before continuing.
Leave the schema and published receipts intact. Keep Drive viewing, native
room reads, existing grants needed by other workflows, and the pilot's
bucket flag. Setting cleanup to `disabled` also stops capture for future
uploads. The assembled rollout can therefore stay at `folders_only` and
`drain` without reopening permanent deletion.

## Older files and binary search

- Files published without a receipt still read as before. They cannot be
  copied as binaries or permanently deleted by these backends. An
  unreceipted binary in an included folder blocks the whole mixed copy.
  Moving a file, trashing and restoring it, or applying the schema does not
  create a receipt. A qualifying plain Markdown source has no binary receipt
  prerequisite.
- `drain` pins exact versions for **new** publications. It does not index
  attachment text. Later enabling `DSS_PRIVATE_DRIVE_SEARCH_ENABLED` also
  queues only new PDF and converted Office publications (including eligible
  new copies under that setting); it does not sweep even previously
  receipted files. Title search stays available under the usual access
  rules. Raster files and the old download-only folder files are not
  attachment text sources.
- No supported binary backfill is shipped. Leave the optional search worker
  off until its [independent prerequisites](../../../self-host/storage-api/drive-files/processing/README.md#optional-attachment-search)
  are qualified. If history is approved later, start with receipted PDFs
  and ready Office renditions in that store. Use bounded resumable pages of
  receipts. Recheck ready metadata, the live original revision and the full
  store and version binding when enqueuing, and do not overwrite existing
  projections or leases. Reuse the worker's exact-version reads and
  revision recheck at completion, and keep the viewer authorization on
  search reads. For unreceipted files, require independent publication
  provenance for the exact bytes and versions, or leave them title-only.
  A key, latest `HEAD`, bucket listing or hosted `DocumentText` cannot
  supply that proof.
  Do not infer deletion eligibility as part of a search backfill.
