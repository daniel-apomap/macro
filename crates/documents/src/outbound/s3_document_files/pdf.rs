//! Validate a canonical PDF with a bounded range before streaming its bytes.

use std::ops::RangeInclusive;

use aws_sdk_s3::{
    error::SdkError,
    operation::get_object::{GetObjectError, GetObjectOutput},
};

use super::S3DocumentFiles;
use crate::domain::pdf_read::{PDF_MEDIA_TYPE, PdfChunks, PdfObject, PdfObjectStore, PdfReadError};

#[cfg(test)]
mod test;

const PDF_HEADER_LENGTH: usize = 9;

impl PdfObjectStore for S3DocumentFiles {
    #[tracing::instrument(name = "pdf.inspect_object", skip_all, err(level = "debug"))]
    async fn inspect_pdf(&self, key: &str) -> Result<PdfObject, PdfReadError> {
        let last = PDF_HEADER_LENGTH - 1;
        let out = self
            .s3
            .get_object()
            .bucket(&self.bucket)
            .key(key)
            .range(format!("bytes=0-{last}"))
            .send()
            .await
            .map_err(|error| {
                if response_status(&error) == Some(416) {
                    PdfReadError::NotFound
                } else {
                    read_error(error)
                }
            })?;
        inspect_response(out).await
    }

    #[tracing::instrument(name = "pdf.read_object", skip_all, err(level = "debug"))]
    async fn stream_pdf(
        &self,
        key: &str,
        object: &PdfObject,
        range: Option<&RangeInclusive<u64>>,
    ) -> Result<PdfChunks, PdfReadError> {
        let mut get = self
            .s3
            .get_object()
            .bucket(&self.bucket)
            .key(key)
            .if_match(&object.etag);
        if let Some(range) = range {
            get = get.range(format!("bytes={}-{}", range.start(), range.end()));
        }

        stream_response(get.send().await.map_err(read_error)?, object, range)
    }
}

async fn inspect_response(mut out: GetObjectOutput) -> Result<PdfObject, PdfReadError> {
    if !pdf_media(&out) {
        return Err(PdfReadError::NotFound);
    }
    let last = PDF_HEADER_LENGTH - 1;
    let length = out
        .content_range()
        .and_then(|range| range.strip_prefix(&format!("bytes 0-{last}/")))
        .and_then(|length| length.parse::<u64>().ok())
        .filter(|length| *length >= PDF_HEADER_LENGTH as u64)
        .ok_or(PdfReadError::Storage)?;
    let etag = out
        .e_tag()
        .filter(|etag| strong_etag(etag))
        .ok_or(PdfReadError::Storage)?
        .to_owned();
    if out.content_length() != Some(PDF_HEADER_LENGTH as i64) {
        return Err(PdfReadError::Storage);
    }

    // Check at most the requested prefix. Do not collect an object if a
    // backend ignores Range or returns a malformed response.
    let mut prefix = [0; PDF_HEADER_LENGTH];
    let mut offset = 0;
    while let Some(chunk) = out.body.next().await {
        let chunk = chunk.map_err(|_| PdfReadError::Storage)?;
        let end = offset + chunk.len();
        prefix
            .get_mut(offset..end)
            .ok_or(PdfReadError::Storage)?
            .copy_from_slice(chunk.as_ref());
        offset = end;
    }
    if offset != PDF_HEADER_LENGTH {
        return Err(PdfReadError::Storage);
    }
    let version = &prefix[5..8];
    if !prefix.starts_with(b"%PDF-")
        || !matches!(version, [b'1', b'.', b'0'..=b'7'] | b"2.0")
        || !matches!(prefix[8], b'\r' | b'\n')
    {
        return Err(PdfReadError::NotFound);
    }
    Ok(PdfObject { length, etag })
}

fn stream_response(
    out: GetObjectOutput,
    object: &PdfObject,
    range: Option<&RangeInclusive<u64>>,
) -> Result<PdfChunks, PdfReadError> {
    let (length, content_range) = match range {
        Some(range) => (
            range.end() - range.start() + 1,
            Some(format!(
                "bytes {}-{}/{}",
                range.start(),
                range.end(),
                object.length,
            )),
        ),
        None => (object.length, None),
    };
    if !pdf_media(&out) || out.e_tag() != Some(object.etag.as_str()) {
        return Err(PdfReadError::Changed);
    }
    if out.content_range() != content_range.as_deref()
        || out.content_length().and_then(|n| u64::try_from(n).ok()) != Some(length)
    {
        return Err(PdfReadError::Storage);
    }

    Ok(Box::pin(futures::stream::unfold(
        out.body,
        |mut body| async {
            body.next().await.map(|chunk| {
                let chunk = chunk.map_err(|_| {
                    tracing::warn!("PDF storage stream ended with an error");
                    anyhow::anyhow!("PDF storage stream failed")
                });
                (chunk, body)
            })
        },
    )))
}

fn pdf_media(out: &GetObjectOutput) -> bool {
    out.content_type()
        .is_some_and(|mime| mime.eq_ignore_ascii_case(PDF_MEDIA_TYPE))
        && out
            .content_encoding()
            .is_none_or(|encoding| encoding.eq_ignore_ascii_case("identity"))
}

fn strong_etag(tag: &str) -> bool {
    tag.strip_prefix('"')
        .and_then(|tag| tag.strip_suffix('"'))
        .is_some_and(|tag| {
            !tag.is_empty() && tag.bytes().all(|b| b.is_ascii_graphic() && b != b'"')
        })
}

fn response_status(error: &SdkError<GetObjectError>) -> Option<u16> {
    error
        .raw_response()
        .map(|response| response.status().as_u16())
}

fn read_error(error: SdkError<GetObjectError>) -> PdfReadError {
    let status = response_status(&error);
    match status {
        Some(404) => PdfReadError::NotFound,
        Some(412) => PdfReadError::Changed,
        _ => {
            tracing::warn!(?status, "could not read from PDF object storage");
            PdfReadError::Storage
        }
    }
}
