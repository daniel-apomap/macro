# Static files (chat images, canvas images, profile pictures)

This optional component runs the upstream `static_file_service` as
`workspace-static-files` and routes the app's `/static-file` prefix to it. The
web app stores channel and document discussion attachments, channel pictures
and profile pictures there. New inline Markdown and Canvas uploads use the
document-bound `workspace-documents` media route.

The hosted service keeps metadata in DynamoDB, hands out presigned S3 upload
URLs, marks a file uploaded when an S3 event arrives over SQS, and CloudFront
serves `/file/{id}`. With `STATIC_FILE_METADATA_BACKEND=postgres` (the
default, `dynamodb`, keeps that behaviour):

- metadata lives in MacroDB's `workspace_static_files.files`;
- the upload URL is this service (`{origin}/static-file/upload/{id}` for
  browsers, `http://workspace-static-files:8080/upload/{id}` for services). It
  checks the acting uploader, the declared type and size when supplied,
  stores the bytes with `If-None-Match: *`, and marks the row uploaded in the
  same request, so no S3 event or queue is needed;
- `GET /static-file/file/{id}` streams the object back. The bucket stays
  private and the browser needs no object-storage CORS or CSP exception.

## Abandoned uploads

The first PUT must start within 10 minutes of reservation. At startup and
every five minutes, each service replica using PostgreSQL checks up to 32
reservations older than 24 hours. It skips locked rows, completed uploads
(even if unattached), files
with a source binding and keys other than the reservation's own `file/{uuid}`.
It never lists the bucket or expires objects by age alone.

The service commits a cleanup claim before deleting the original. If the
upload recorded its digest first, cleanup cannot claim it. If cleanup wins,
even a delayed PUT cannot record success. The claim stays in place until the
object delete succeeds and the service removes the row. A failed delete or
interrupted batch becomes eligible for another attempt after 24 hours.
Monitor the service logs for `abandoned upload` failures.

Keep the private bucket exclusive to this database. Never reuse file IDs or
clear claims. Cleanup cannot find objects with no reservation row. Deletions
are permanent in this unversioned bucket. Back up the table and bucket together.

## Who can read a file

- An unbound new upload is private to its uploader. The first valid message
  attachment binds it permanently to that source. Only the uploader's own
  post (including verified bot attribution), or its legacy chat as owner, can
  establish the binding. A repost can keep the reference but does not grant
  access. Removing the source attachment or deleting the message, thread or
  parent does not turn it back into an unbound upload.
- Channel messages and channel pictures require active participation in their
  channel. Document discussions and legacy chat attachments require a
  current View grant. The uploader also needs current parent access once
  bound. Channel pictures must still be selected on that channel.
- Profile pictures are the only workspace-wide files. The browser reserves
  with `?purpose=profile_picture`. This binds the upload to the signed-in
  profile UUID, checks its raster image type, and precludes using it as a
  message attachment. `workspace-auth` accepts only that profile's uploaded
  picture. It becomes readable by any signed-in workspace member only when
  selected. Replacing or removing it withdraws workspace-wide access.
- Metadata, full bytes, HEAD, ranges, sized URLs and the existing
  `/api/file/{id}/presigned-url` all check the same rule. In this mode the
  last route returns the authenticated same-origin file URL, never an S3
  signature. In-network readers need the acting user, not just the internal
  key. Old reservations with no recorded purpose cannot be read or completed.

## What the gateway does

- `/static-file/api/file…` (reserve, metadata, delete): reads use the read
  verifier, changes need the exact `Origin`; bodies up to 4 KiB.
- `PUT /static-file/upload/{uuid}`: exact `Origin`, bodies up to 25 MiB.
- `GET` and `HEAD /static-file/file/{uuid}`: after the
  [media session check](../media-session/README.md), server-reserved UUIDv7s
  go to static files and other canonical UUIDs go to `workspace-documents`.
  The editor uses UUIDv4. A denied or missing read never switches stores.
  Cross-site requests are refused before either service sees the request.
- The service gets only the checked session cookie and an allowlist of
  headers. `/static-file/internal`, Swagger and health stay unreachable.

Responses render only raster images, video and audio inline. Everything
else is sent as an attachment, and every file carries
`Content-Security-Policy: sandbox; default-src 'none'` and `nosniff`, because
the files share the app's origin. The gateway and static file service return
`Cache-Control: private, no-store` so browser and proxy caches cannot answer a
later read after revocation. Bytes a client has already downloaded cannot be
recalled.

## Enable

1. Apply MacroDB migrations through `index_abandoned_static_uploads` as the
   migration owner before upgrading the service. The unique object key index
   stops the upgrade if rows share a key. Resolve duplicates without deleting
   live bytes and drop any invalid index before retrying.
2. Create a dedicated non-owner login (for example `pilot_static_files`) with
   a small connection limit, and apply [`grants.sql`](grants.sql) as the
   MacroDB owner: `psql -X -v static_files_role=<login> -f grants.sql`. It
   gets metadata writes and column reads for the existing access checks.
   Reapply this script on upgrade for `cleanup_claimed_at` write access. It
   gets no Better Auth access, and cannot write the origin binding. The script
   enables three triggers on the existing attachment and channel tables. They
   remain disabled on hosted installs. The private file service refuses to
   start if they are missing or disabled.
3. Create a private bucket on the existing object service, unversioned, with
   no public access, CORS or lifecycle that removes live keys. Give the
   service its own identity limited to `GetObject`, `PutObject` and
   `DeleteObject` on `file/*` in that bucket. The UpCloud pilot provisions
   both with `enable_static_file_storage` ([`static-files.tf`](../../upcloud-workspace/pilot/static-files.tf)).
4. Create the Secret `workspace-static-files-config` with `DATABASE_URL`
   (`sslmode=verify-full`, the CA is mounted at `/trust/ca.crt`),
   `STATIC_STORAGE_BUCKET`, `AWS_ENDPOINT_URL_S3` (HTTPS), `AWS_ACCESS_KEY_ID`
   and `AWS_SECRET_ACCESS_KEY`. The deployment also reads the existing
   `workspace-auth-config` (JWT secret, audience, issuer),
   `workspace-storage-config` (`INTERNAL_API_KEY`, `MACRO_API_TOKEN_ISSUER`)
   and `workspace-storage-secrets` (`MACRO_API_TOKEN_PUBLIC_KEY`).
5. Build the image with [`service.Dockerfile`](../web/service.Dockerfile)
   and `SERVICE=static_file_service`, and pin its digest in the overlay.
6. Add `self-host/static-files` under `components:` (it needs `storage-api`
   and `storage-api/browser-graphql`; the UpCloud pilot uses
   `upcloud-workspace/pilot/static-files`). Allow the pod egress to MacroDB
   and the object endpoint; the base policy grants DNS only. The component
   points storage's `OVERRIDE_STATIC_FILE_SERVICE_URL` at the service and
   admits storage to it. Canvas needs the existing private document media
   bucket and route.
7. Reapply `services/workspace-auth/grants.sql`, then ship the web, auth,
   document media, DSS and static file changes together. The auth and SFS
   runtimes must agree on `{origin}/static-file`, and the channel picture
   client must forward its verified acting user.

## Check

Run the gateway suite in a Linux container with Nginx:
`python3 -B ../media-session/test_proxy.py`. With a disposable PostgreSQL
(migrated MacroDB) set `DATABASE_URL` and run
`cargo test -p static_file_service`. For cleanup races and retries alone, run
`cargo test -p static_file_service cleanup_`. To exercise byte I/O and scoped access
against real local S3, set `AWS_ENDPOINT_URL_S3`, local S3 credentials, and
`TEST_STATIC_STORAGE_BUCKET` to a disposable private bucket, then run
`cargo test -p static_file_service private_store_checks_all_read_routes_after_revocation -- --ignored`.

## Gaps

- **No resized variants.** The hosted CloudFront `image_optimizer` serves
  `?size=` thumbnails; here the original is returned. Uploads are limited to
  25 MiB, so a page of thumbnails can cost that much per image.
- **Uploads over 25 MiB fail** (413), including chat videos the hosted
  service would accept. Two uploads per replica are held in memory at once.
- Signed-out viewers of shared documents cannot load private media. Raw
  static URLs in legacy editor content, agent transcripts, form branding
  and other integrations do not establish or broaden a file's audience.
  Consumers that still assume an unauthenticated CDN URL need a checked
  attachment integration before enabling that workflow. Existing static
  SFS media without a trusted binding is not promoted or backfilled. Old
  SFS UUIDv4 links do not route to SFS after this cutover; existing editor
  UUIDv4 links keep their original document-store URL and check.

## Rollback

Remove the component from the overlay and apply it: the gateway sends
`/static-file/file/` to `workspace-documents` again and the other routes
answer 404, as before. Scale `workspace-static-files` to zero, then revoke
the grants and disable the login and object identity. Drop the dedicated login
only after revoking its dependencies in that database. Leave the file source
triggers enabled while any private file writer or reader remains. The table
and objects stay for a later
re-enable; links already saved in messages and profiles stop loading while
the component is off.
