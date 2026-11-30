# syntax=docker/dockerfile:1
# Supply the verified convert_service binary as the converter build context.
FROM debian:trixie-slim
RUN apt-get update && apt-get install -y --no-install-recommends \
      bubblewrap fonts-liberation libreoffice-writer poppler-utils python3 util-linux \
    && apt-get clean && rm -rf /var/lib/apt/lists/*
COPY --from=converter --chmod=0555 convert_service /usr/local/bin/convert_service
COPY --chmod=0444 preview.py /usr/local/lib/preview.py
COPY --chmod=0444 folder_archive.py /usr/local/lib/folder_archive.py
COPY --chmod=0444 sandbox-passwd /usr/local/lib/sandbox-passwd
USER 1000:1000
EXPOSE 8090
ENTRYPOINT ["/usr/bin/python3", "-I", "/usr/local/lib/preview.py"]
