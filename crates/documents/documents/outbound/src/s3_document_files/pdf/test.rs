use super::*;
use aws_sdk_s3::primitives::ByteStream;
use futures::StreamExt;

#[tokio::test]
async fn probe_requires_pdf_header_media_type_and_exact_range() {
    for (mime, data, content_range, eligible) in [
        ("application/pdf", b"%PDF-1.7\n", Some("bytes 0-8/80"), true),
        ("text/html", b"%PDF-1.7\n", Some("bytes 0-8/80"), false),
        (
            "application/pdf",
            b"%PDF-xxx\n",
            Some("bytes 0-8/80"),
            false,
        ),
        ("application/pdf", b"%PDF-1.7\n", None, false),
    ] {
        let out = GetObjectOutput::builder()
            .content_type(mime)
            .content_length(9)
            .set_content_range(content_range.map(str::to_owned))
            .e_tag("\"tag\"")
            .body(ByteStream::from_static(data))
            .build();
        let result = inspect_response(out).await;
        assert_eq!(result.is_ok(), eligible);
        if let Ok(object) = result {
            assert_eq!(object.length, 80);
            assert_eq!(object.etag, "\"tag\"");
        }
    }
}

#[tokio::test]
async fn opens_only_the_validated_representation_and_range() {
    let object = PdfObject {
        length: 80,
        etag: "\"tag\"".to_string(),
    };
    for (tag, content_range) in [
        ("\"tag\"", "bytes 76-79/80"),
        ("\"replacement\"", "bytes 76-79/80"),
        ("\"tag\"", "bytes 72-75/80"),
    ] {
        let out = GetObjectOutput::builder()
            .content_type("application/pdf")
            .content_length(4)
            .content_range(content_range)
            .e_tag(tag)
            .body(ByteStream::from_static(b"data"))
            .build();
        let result = stream_response(out, &object, Some(&(76..=79)));
        if tag != object.etag {
            assert!(matches!(result, Err(PdfReadError::Changed)));
        } else if content_range != "bytes 76-79/80" {
            assert!(matches!(result, Err(PdfReadError::Storage)));
        } else {
            assert_eq!(result.unwrap().next().await.unwrap().unwrap(), b"data"[..]);
        }
    }
}
