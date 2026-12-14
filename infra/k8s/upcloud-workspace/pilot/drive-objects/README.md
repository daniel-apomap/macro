# UpCloud object storage for Drive

This opt-in adds one versioned bucket and a scoped DSS identity on the
existing private object service. It does not change the folder-file or media
buckets, their credential, or their network policy.

## Prepare the bucket and identity

1. From the [pilot root](../README.md#state-and-apply), save a locked plan:

   ```sh
   umask 077
   tofu plan -lock=true -var=enable_drive_object_storage=true -out=drive-objects.tfplan
   ```

   Apply it only if it adds exactly `macro-pilot-drive-documents`, the
   `macro-pilot-dss-objects` user, its policy and their attachment. The bucket
   has `prevent_destroy`; once provisioned, keep the input on even when
   rolling the application back.
2. With a separate administrative S3 credential,
   [enable versioning](https://upcloud.com/docs/guides/enable-and-manage-s3-object-versioning/)
   and confirm it reports `Enabled`. The bucket resource does not set it.
3. Issue an access key for `macro-pilot-dss-objects` into the secret manager,
   not OpenTofu (state would retain it). The policy allows
   `GetBucketVersioning` on the bucket and `GetObject`, `PutObject` and
   `DeleteObjectVersion` on `macro|*/*/*`. DSS, not S3, checks ownership, file
   type and revision, and must name the exact version when compensating.

`enable_drive_object_version_reads` adds only `s3:GetObjectVersion` on the
same keys. [Private Drive search](../../../self-host/storage-api/drive-files/processing/README.md#search-indexing)
requires it to index the exact published PDF or Office preview.

### If the state lock fails

OpenTofu takes the lock with a conditional `PutObject` (`If-None-Match: *`)
on the state key's `.tflock`. If that returns 412 while `GetObject` returns
404, pause all writers and have the state owner inspect the lock's version
history with an identity allowed to read it. Removing stale lock records and
delete markers (never state versions) has restored locking before; keep
provider request IDs for a support case if it recurs. A 403 is a credential
problem. Only the owner of a readable lock may release it. Never bypass
locking, guess a lock ID, create resources in the console, or copy state to
another backend to resume work.

### If the resources already exist

Stop before apply and confirm who owns them; never adopt by name alone. An
authorized reconciliation imports under the normal lock (IDs start with the
**application** object service UUID):

| Address | Import ID |
| --- | --- |
| `upcloud_managed_object_storage_bucket.drive[0]` | `<app-uuid>/macro-pilot-drive-documents` |
| `upcloud_managed_object_storage_user.drive[0]` | `<app-uuid>/macro-pilot-dss-objects` |
| `upcloud_managed_object_storage_policy.drive[0]` | `<app-uuid>/macro-pilot-drive-objects` |
| `upcloud_managed_object_storage_user_policy.drive[0]` | `<app-uuid>/macro-pilot-dss-objects/macro-pilot-drive-objects` |

The plan must show exactly four imports and no other change; a second
locked plan must show none. Separately verify versioning and every policy
attached to the identity.

## Wire the release

Create the Secret `workspace-storage-drive-objects` out of band:

| Key | Value |
| --- | --- |
| `AWS_ENDPOINT_URL_S3` | Bare HTTPS origin of the private S3 endpoint, port 443. |
| `DOCUMENT_STORAGE_BUCKET` | `macro-pilot-drive-documents`. |
| `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` | The DSS user's key pair, not the `workspace-documents` writer's. |

Add `upcloud-workspace/pilot/drive-objects` and `pilot/storage-reader` under
`components:`, plus `self-host/storage-api/drive-files/browser` for PDF and
images (the full [Drive files component](../../../self-host/storage-api/drive-files/README.md)
needs a parser worker the pilot does not run). Patch the egress `matchName`
to the **same hostname** as in the Secret; no wildcard, IP range or port 4443:

```yaml
patches:
  - target: {kind: CiliumNetworkPolicy, name: pilot-dss-drive-object-egress}
    patch: |-
      - op: replace
        path: /spec/egress/0/toFQDNs/0/matchName
        value: private-objects.example.test
```

Do not widen `pilot-object-egress`, which belongs to `workspace-documents`.
To rotate, add a new DSS key pair, verify it, then revoke the old one.

## Offline checks

In a disposable copy of `pilot/` with no credentials, `tofu test` runs
[`tests/drive_objects.tofutest.hcl`](../tests/drive_objects.tofutest.hcl)
against a mock provider:

```sh
tofu init -backend=false -lockfile=readonly
tofu validate
tofu test
```

This does not test UpCloud's IAM or Cilium enforcement; repeat the positive
and denied S3 checks with disposable objects and the scoped credential.
