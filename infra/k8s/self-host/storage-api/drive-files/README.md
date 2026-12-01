# Private Drive files

This optional component connects the existing Drive file picker, PDF viewer
and Image block to upstream DSS. PNG, JPEG, GIF and WebP use authenticated
original bytes without server-side image decoding. DOCX and PPTX open as PDF
previews, with the original available through **Download DOCX** or
**Download PPTX**. The private profile does not edit either Office format.
The shared picker still offers more file types than this profile
accepts. Add the separate [Drive processing component](processing/README.md)
for bounded folder ZIP extraction and PDF, DOCX and PPTX text reads. Other file types,
annotation writes and permanent file deletion are not enabled by this component.
See the separate [private lifecycle backends](../file-lifecycle/README.md).

## Install together

1. Include `self-host/storage-api`, `storage-api/runtime`, `storage-api/sync`,
   and `storage-api/browser-graphql` in the meetings-profile release as usual.
   Use the gateway's `/_workspace/authorize-storage` and
   `/_workspace/authorize-storage-read` subrequests with an auth image that
   implements `/_workspace/session/check` and `/_workspace/session/check-read`.
   Then select one Drive component:
   - `self-host/storage-api/drive-files/browser` enables PDF and raster image
     uploads. It does not create a preview Deployment, Service, or network
     policies for conversion. Leave `DSS_PRIVATE_DRIVE_CONVERTER_ORIGIN` unset.
   - `self-host/storage-api/drive-files` includes the browser component and adds
     DOCX and PPTX uploads. Use it only with a qualified preview worker (steps 5–6).

   Keep `storage-api/sync/browser` for the four native editor create routes.
2. Apply [`runtime/grants.sql`](../runtime/grants.sql),
   [`sync/grants.sql`](../sync/grants.sql), then [the file grants](grants.sql)
   to DSS's dedicated non-owner MacroDB role before enabling routes. The file
   grants include direct document sharing and preserve the existing native-room
   notification projection installed by the room writer grants. They do not
   grant access to room content. Use the normal MacroDB migration ledger,
   including `support_private_drive_pptx` and `validate_private_drive_pptx_receipts`
   before the PPTX-capable DSS image. No new DB login, Kafka topic or S3 event
   target is needed.
3. Keep `OVERRIDE_APP_SERVICE_URL` equal to the HTTPS workspace origin and
   `DSS_SQS_CONSUMERS_ENABLED=false`. Build the `MODE=selfhost` web image from
   the same release. Keep converted DOCX viewing on and the Office editors off
   (`VITE_ENABLE_DOCX_TO_PDF=true`, `VITE_ENABLE_DOCX_EDITOR=false`,
   `VITE_ENABLE_PPTX_EDITOR=false`).
4. Point `AWS_ENDPOINT_URL_S3` and `DOCUMENT_STORAGE_BUCKET` at the private,
   **versioned** UpCloud Object Storage endpoint and bucket. Do not use the
   DOCX staging or folder-files buckets. Grant just `GetBucketVersioning`,
   `GetObject`, `PutObject` and `DeleteObjectVersion` for the bucket and app's
   canonical document prefixes. Keep anonymous access, other writers, and
   unversioned deletion off. The service requires version IDs and uses the
   existing path-style SigV4 client. Allow DSS TCP 443 only to the approved
   object endpoint and verify its TLS certificate. The browser needs no S3
   reachability, CORS or CSP exception.
   The UpCloud pilot has a [separate object component](../../../upcloud-workspace/pilot/drive-objects/)
   for this bucket, scoped identity and FQDN egress.
5. For Office uploads, build the file-only entry point from the same source as
   the release, for the worker's architecture and the preview image's libc.
   From the repository root, for example on Linux amd64:

   ```sh
   SQLX_OFFLINE=true cargo build --locked --release -p convert_service --bin convert_service
   converter_dir=$(mktemp -d)
   install -m 0755 target/release/convert_service "$converter_dir/convert_service"
   strip "$converter_dir/convert_service"
   docker buildx build --load --platform linux/amd64 \
     --build-context "converter=$converter_dir" \
     -t workspace-drive-preview:local \
     infra/k8s/self-host/storage-api/drive-files
   ```

   This build loads a local image. It does not publish one. Pin the web,
   DSS and preview images by their registry manifest digests for a release.
   The preview worker invokes only `--convert-file`; it does not start the
   hosted converter server or connect to hosted dependencies.
6. Qualify the pinned image and the CNI policy on each eligible Linux node.
   This image uses `RuntimeDefault` plus a per-file seccomp filter. It does
   not require nested user namespaces. Take a previously qualified worker
   out of rotation when changing its image, kernel or runtime. Verify DOCX
   and PPTX conversion, PDF text extraction and scratch cleanup with synthetic files.
   Verify that DSS can reach port 8090, that the gateway can reach it only
   with the processing component installed, and that other pods cannot.
   Verify that the parser pod has no egress.
   The startup checks cannot verify a CNI policy. Only then label the node
   `workspace-drive-preview-profile=seccomp-v1`. The old Bubblewrap node
   label does not admit this image. Keep the browser-only component
   if the checks fail. Installations that require a separate guest kernel
   must also qualify the image on their sandboxed runtime. Do not remove
   that runtime or reuse an older image's qualification to enable this one.
   See the [pilot worker and CNI checks](../../../upcloud-workspace/pilot/drive-objects/worker-qualification.md).

`DSS_PRIVATE_DRIVE_UPLOADS=true` enables private uploads. A configured
`DSS_PRIVATE_DRIVE_CONVERTER_ORIGIN` also enables uploads for existing
full-profile deployments. Without a converter, DSS refuses new DOCX and PPTX
uploads before reservation. Already published Office previews and originals stay
available with the same authorization checks. Keep converted DOCX viewing on.
If neither upload setting is present, `DSS_PRIVATE_PDF_READS=true` retains the
existing read-only PDF profile.

Private PPTX files are preview-only. Do not mount the Drive object identity in
another host that parses presentations in-process. Generic single-document
copy refuses converted PPTX. Copying an eligible presentation with its folder
requires the separate [binary-copy opt-in](../file-lifecycle/README.md#duplicate-a-tree-with-private-binaries).

## Request and cleanup boundaries

DSS reserves a pending document through the existing `POST /dss/documents`
contract. The `presignedUrl` field gives the existing upload client a
same-origin PUT URL. The signed ticket binds the document, initial revision,
format and SHA-256 for ten minutes. It grants no access by itself. The gateway
verifies the live session on every write. DSS requires a session, an Owner
receipt for the PUT, and current Edit access on the destination folder.
DSS resolves new upload link permissions with the same owner-team and file-type
defaults as the upstream document creator. Folder grants still apply. Stored
checksums come from the bytes, not merely the request header.

The upload limit is 25 MiB. At most two uploads per DSS process hold bodies
or publish, with a 30-second body deadline. The worker accepts one conversion
at a time. The self-hosted browser queues ordinary document uploads before
reservation so a multi-file selection does not compete with itself for the
converter. Server limits still apply across users and tabs. The worker
checks the Office package and its expected main part in a child process and
limits output to 32 MiB. The
child shares the pod's kernel, namespaces and non-root UID with the
supervisor. It gets a temporary working directory on a bounded memory
volume, a short list of environment variables, resource limits and a seccomp
filter that denies IP sockets. The supervisor runs as PID 1 and clears
processes and scratch between files. There are no credentials, service
tokens, persistent volumes or host mounts. Conversion has a 37-second
deadline after receipt of the body. The pod has separate CPU and memory
limits. Updated parser and PDF.js releases,
font/fidelity checks and a company malware policy are still operator
responsibilities. The format checks do not certify content as safe.

DSS checks the same document and folder again before switching to `ready`.
PDFs use `{owner}/{document_id}/{static_version_id}`. DOCX and PPTX use the
canonical versioned key for the source and `{owner}/{document_id}/converted.pdf`
for the rendition. DOCX uses the original Word BOM, with no editable parts.
PPTX uses the original `DocumentInstance`; a separate revision makes the
rendition ineligible. Only complete validated content changes readiness.
Publication locks the reservation so concurrent PUT and cancel cannot
replace or remove a ready file. Failures with known S3 version IDs compensate
only those versions. An indeterminate commit is never followed by deletion.
The browser cancels a rejected upload via its PUT URL and DSS trashes only
pending reservations. Permanent file deletion requires the separate opt-in
and a receipt written during publication.

An abandoned reservation, pod crash, or lost S3 response can still leave
pending metadata or an unreferenced object version. Configure noncurrent
version retention consistent with backups. Do not expire live keys or run a
bucket/prefix delete for an incomplete upload. Audit old pending rows and
ambiguous writes in a maintenance window with the writer paused. Check the
document ID, format, pinned revision and lifecycle before retiring individual
versions. No automated durable orphan sweeper ships with this slice.

The gateway forwards only the reviewed paths and methods. Shared
`GET`/`HEAD /dss/documents/{uuid}` and `location_v3` use DSS for binary files
and persisted native rooms. Other metadata methods keep their legacy routing.
Auth checks apply again to the preview GET/HEAD/Range and original Office fetch.
Responses keep the existing metadata, location and export shapes. Byte
responses are same-origin attachments with no cache, no MIME sniffing and a
sandbox policy. The upstream PDF.js viewer fetches bytes rather than navigating
or embedding the URL. A bearer URL is not issued. Legacy S3 download signing
remains unchanged outside the private profile.

Direct document grants also go to DSS under this profile. The same upstream
handlers read Share state and list, set or remove a direct user grant for a
native or binary document. Folder grants keep their existing routing and
inheritance. Permission tokens and native sync sockets still go to
`workspace-documents`. Keep the base gateway's
[request-path guard](../../web/request-path-map.conf) for encoded recipients.
This component does not expose access request submission or review, or
enable the hosted notification dispatcher.

## Qualify without a provider

From the repository root on disposable Linux, run the checked-in route and
worker fixtures with your local Nginx and `convert_service` binary:

```sh
drive=infra/k8s/self-host/storage-api/drive-files
timeout 30s python3 -B "$drive/test_proxy.py"
WORKSPACE_CONVERT_BINARY=/path/to/convert_service \
  timeout 60s python3 -B "$drive/test_preview.py"
timeout 60s python3 -B -m unittest discover -s "$drive" -p test_processing.py
```

- Set `WORKSPACE_NGINX_BIN` if Nginx is not on `PATH`. The test uses loopback
  doubles. If Chromium is installed, it also exercises an authenticated fetch
  with the browser sandbox on. Do not disable it if the browser check fails.
- The Office fixture sends synthetic DOCX and PPTX through the real seccomp and
  LibreOfficeKit path, checks the output text with `pdftotext`, and checks
  rejection and cleanup. Run the worker tests inside a disposable Linux
  container with its own PID namespace, as the worker UID, with
  `python3-seccomp`, LibreOffice Writer and Impress, and Poppler. Running the test process
  as PID 1 exercises cleanup of child processes. These fixtures do not
  qualify the release image, Kubernetes seccomp or the site's CNI policy.
- The processing suite checks the bounded ZIP protocol and PDF text
  extraction. See the [processing acceptance checks](processing/README.md#disposable-checks).
- Generate synthetic files on the checkout only:
  `python3 infra/k8s/self-host/storage-api/drive-files/make_fixtures.py /tmp/drive-fixtures`.
  On a **disposable** local workspace with a versioned S3 emulator, this
  component, the self-host web build, Chromium, and Mailpit with two enrolled
  fixture accounts, run
  `node infra/k8s/self-host/storage-api/drive-files/browser.mjs /tmp/drive-fixtures`.
  Set `WORKSPACE_E2E_ORIGIN`, `WORKSPACE_E2E_MAILPIT`,
  `WORKSPACE_E2E_OWNER_EMAIL`, `WORKSPACE_E2E_EDITOR_EMAIL`, and
  `CHROMIUM_PATH` as for the existing workspace browser fixtures. Use a team
  default of Off for the fixture's independent grant/revoke checks. Specify
  `pdf`, `docx`, `pptx`, `png`, or `batch` after the directory to select checks. Use
  `pdf-raster` without a worker to verify new Office upload rejection and PDF/PNG
  success. Keep the Chromium renderer sandbox enabled. The check uses the
  real Drive picker, reloads the folder, verifies that the viewer renders the
  fixture, and checks range reads, the original Office bytes through export, and
  access before and after direct or inherited grant revocation. When testing a
  switch to the browser component, reopen and export synthetic DOCX and PPTX
  published by the full component before the switch. Run the sync fixture
  against the same render for native metadata, location and direct-grant
  compatibility.

The worker-free browser fixture exercises PDF and PNG. Qualify JPEG, GIF and
WebP in the paired app before relying on them. The synthetic conversion
checks do not prove document or slide layout fidelity. The private upload path
does not support Office editing, legacy `.doc` or `.ppt`, macro-enabled `.docm`
or `.pptm`, or workbook conversion. The [offline import
Job](../../conversion/README.md) has additional filters for trusted
imports. It is not an upload fallback.

Verify real UpCloud SigV4 requests, versioned compensation, PDF ranges and
the paired release in a separately authorized rollout. For the full component,
also qualify the node sandbox. Do not cut over just because the manifests render.

## Roll back

To stop new Office uploads, first disable any [processing opt-ins](processing/README.md#disposable-checks).
Then switch to the browser component and remove the converter origin. Once
PPTX files are published, retain the PPTX-capable DSS and web images and schema
so they stay readable. Do not roll back to an older worker that lacks Impress.

To pause browser uploads after publishing files, override the two upload
locations in [`drive-files.conf`](browser/drive-files.conf) to return 503:
`POST /dss/documents` and the `private-upload` ticket route. Do not let either
fall through to the legacy proxy. Keep `DSS_PRIVATE_DRIVE_UPLOADS=true`:
DSS currently uses the upload profile to enable existing Office and raster
reads too. Keep `DSS_PRIVATE_PDF_READS=true`, the matching read routes and
bucket access. Verify the write denials and reopen previously published
fixtures with the usual grants before adopting the rollback. Keep the bucket
and all ready objects intact.
