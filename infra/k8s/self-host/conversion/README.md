# Offline Office conversion

The `convert_service` binary can run one local conversion and exit. This
mode does not start an HTTP server or connect to MacroDB, SQS, Lambda, S3 or
Doppler. It uses the upstream LibreOfficeKit worker's format filters and
timeout. It accepts up to 25 MiB of input and refuses to replace an output.

```sh
cargo build --locked --release -p convert_service --bin convert_service
LOK_PATH=/usr/lib/libreoffice/program target/release/convert_service \
  --convert-file source.docx preview.pdf
```

Supported pairs are DOCX/PPTX to PDF, XLSX to HTML, and DOC/XLS/PPT to the
corresponding modern Office format. Do not serve generated HTML from the
workspace origin. Treat output as untrusted content.

For a batch import, package the built binary, compatible LibreOffice
libraries (Writer, Calc and Impress), and approved fonts into a company image
with `convert_service` as its entrypoint. Pin the image digest in `job.yaml`.
Provide dedicated input/output PVCs for this job only. Keep the input read-only
and do not mount a shared document store, credentials or a service account.
Apply `isolation.yaml` before creating the Job, in a namespace with an
enforcing CNI and no policies granting it additional network access.

The example is an **operator Job for trusted imports**. It does not expose
arbitrary employee uploads or add an Office editor to Drive.
The optional [private Drive preview worker](../storage-api/drive-files/README.md)
reuses the file-only command inside a fresh sandbox for each DOCX. Do not use
this trusted-import Job to process browser uploads.
