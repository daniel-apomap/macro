# syntax=docker/dockerfile:1
# Supply the verified convert_service binary as the converter build context.
FROM debian:trixie-slim
RUN apt-get update && apt-get install -y --no-install-recommends \
      fonts-liberation libreoffice-impress libreoffice-writer poppler-utils python3 python3-seccomp \
    && apt-get clean && rm -rf /var/lib/apt/lists/* \
    && useradd --uid 10090 --user-group --no-create-home --home-dir /scratch \
         --shell /usr/sbin/nologin drive-parser
COPY --from=converter --chmod=0555 convert_service /usr/local/bin/convert_service
COPY --chmod=0555 preview.py jail.py folder_archive.py /usr/local/lib/drive-parser/
ENV TMPDIR=/scratch
USER 10090:10090
EXPOSE 8090
ENTRYPOINT ["/usr/bin/python3", "-I", "/usr/local/lib/drive-parser/preview.py"]
