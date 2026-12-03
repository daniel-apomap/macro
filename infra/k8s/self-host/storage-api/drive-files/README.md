# Private Drive files

Connects the Drive file picker, PDF viewer and Image block to upstream DSS.
PNG, JPEG, GIF and WebP serve their original bytes. DOCX and PPTX open as PDF
previews with the original available for download; Office formats are not
editable. The [processing component](processing/README.md) adds folder ZIP
import and text reads; permanent deletion and copy are the
[lifecycle backends](../file-lifecycle/README.md).

## Install together

1. Install `storage-api`, `runtime`, `browser-graphql`, `route-all` and
   `sync`. Then select one:
   - `drive-files/browser`: PDF and raster uploads, no preview worker. Leave
     `DSS_PRIVATE_DRIVE_CONVERTER_ORIGIN` unset.
   - `drive-files`: also DOCX and PPTX, with the preview worker (steps 4-5).
2. Apply [`grants.sql`](grants.sql) (the room schema reads for the share
   projection) as the owner, on top of the route-all grants. Apply the
   MacroDB migrations, including `support_private_drive_pptx`, before the
   PPTX-capable DSS image.
3. Keep `OVERRIDE_APP_SERVICE_URL` equal to the workspace origin and
   `DSS_SQS_CONSUMERS_ENABLED=false`. Build the `MODE=selfhost` web image
   with `VITE_ENABLE_DOCX_TO_PDF=true` and both Office editors off.
   Point `AWS_ENDPOINT_URL_S3` and `DOCUMENT_STORAGE_BUCKET` at the private,
   **versioned** bucket. Grant only `GetBucketVersioning`, `GetObject`,
   `PutObject` and `DeleteObjectVersion` on its document prefixes; no
   anonymous access or unversioned deletion. The pilot's
   [object component](../../../upcloud-workspace/pilot/drive-objects/)
   provides the bucket, identity and FQDN egress.
4. For Office uploads, build the converter from the release source for the
   worker's architecture and libc:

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

5. Qualify the pinned image and CNI policy on each node, then label it `workspace-drive-preview-profile=seccomp-v1`. The worker
   runs with `RuntimeDefault` plus a per-file seccomp filter, no credentials,
   no egress and only DSS (and the gateway with processing) as peers.

`DSS_PRIVATE_DRIVE_UPLOADS=true` enables uploads; without a converter DSS
refuses new Office uploads but keeps serving published ones.
`DSS_PRIVATE_PDF_READS=true` alone keeps a read-only PDF profile.

## Boundaries

DSS reserves a pending document on `POST /dss/documents` and returns a
same-origin PUT URL with a ten-minute ticket bound to the document,
revision, format and SHA-256. The gateway's `private-upload` route checks
the live session and exact Origin on every write; DSS requires Owner and
Edit on the destination folder. Uploads are limited to 25 MiB, two per DSS
process, with a 30-second body deadline; conversion has a 37-second deadline
and 32 MiB output. Other Drive reads, shares and trash go to DSS through
route-all; document filing (`PATCH /dss/documents/{id}`) stays on
`workspace-documents`.

Publication commits only complete, validated content and compensates only
known S3 versions. An abandoned reservation or lost S3 response can leave a
pending row or an unreferenced version: keep noncurrent-version retention in
line with backups and never delete by prefix.

## Tests

With Nginx, `python3 -B test_proxy.py` checks the gateway routes. In a
disposable Linux container with the worker's packages,
`WORKSPACE_CONVERT_BINARY=/path/to/convert_service python3 -B test_preview.py`
and `python3 -B -m unittest test_processing` check conversion, the ZIP
parser and cleanup in the seccomp jail. These do not qualify the release
image or the CNI policy.

## Roll back

To stop Office uploads, first disable processing, then switch to
`drive-files/browser` and remove the converter origin. Keep the
PPTX-capable images and schema once PPTX files exist. To pause all uploads,
add gateway locations that answer 503 for `POST /dss/documents` and the
`private-upload` route; keep `DSS_PRIVATE_DRIVE_UPLOADS=true`, which also enables Office and raster
reads, and keep the bucket intact.
