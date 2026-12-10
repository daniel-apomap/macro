use std::ops::RangeInclusive;

use bytes::Bytes;
use futures::StreamExt;
use macro_authorization_inbound::CODE_EXECUTION_HEADER;
use wiremock::matchers::{method, path, query_param};
use wiremock::{Mock, MockServer, ResponseTemplate};

use super::*;
use documents_core::{
    content::DocumentContentLocation,
    pdf_read::{PdfChunks, PdfObject, PdfObjectStore, PdfReadError, PrivatePdfService},
    ports::MockDocumentRepo,
    text::private::{PdfTextExtractor, PrivateTextService},
};

const ID: &str = "019a055e-2ba3-7ff1-ab1f-93f8381798b2";
const TEXT_ROUTE: &str = "/019a055e-2ba3-7ff1-ab1f-93f8381798b2/text-content";
const ORIGINAL_PDF: &[u8] = b"%PDF-1.4\nOriginal PDF bytes";
const CONVERTED_DOCX: &[u8] = b"%PDF-1.4\nConverted DOCX bytes";

struct PdfBytes;

impl PdfBytes {
    fn contents(key: &str) -> &'static [u8] {
        match key.rsplit('/').next() {
            Some("42") => ORIGINAL_PDF,
            Some("converted.pdf") => CONVERTED_DOCX,
            _ => panic!("expected the original PDF or converted DOCX"),
        }
    }
}

impl PdfObjectStore for PdfBytes {
    async fn inspect_pdf(&self, key: &str) -> Result<PdfObject, PdfReadError> {
        Ok(PdfObject {
            length: u64::try_from(Self::contents(key).len()).unwrap(),
            etag: "\"fixture-version\"".to_string(),
        })
    }

    async fn stream_pdf(
        &self,
        key: &str,
        _: &PdfObject,
        range: Option<&RangeInclusive<u64>>,
    ) -> Result<PdfChunks, PdfReadError> {
        assert!(range.is_none());
        Ok(futures::stream::iter([Ok(Bytes::from_static(Self::contents(key)))]).boxed())
    }
}

#[derive(Clone, Default)]
struct TextProcessor {
    calls: Arc<Mutex<Vec<Bytes>>>,
}

impl PdfTextExtractor for TextProcessor {
    async fn extract(&self, bytes: Bytes) -> Result<Option<String>, DocumentError> {
        let text = match bytes.as_ref() {
            ORIGINAL_PDF => "PDF plaintext",
            CONVERTED_DOCX => "Word preview plaintext",
            _ => panic!("non-PDF bytes reached the processor"),
        };
        self.calls.lock().unwrap().push(bytes);
        Ok(Some(text.to_string()))
    }
}

#[tokio::test]
async fn private_text_routes_live_markdown_and_ready_binary_formats_without_hosted_fallback() {
    let (mut state, documents, access, _) = test_state(NonUserOwners::Disabled);
    *documents.document_owner.lock().unwrap() = Some(Owner::User(user("macro|owner@example.test")));
    let lexical = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path(format!("/markdown/{ID}")))
        .and(query_param("target", "internal"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({"data": "# Live edit"})))
        .expect(1)
        .mount(&lexical)
        .await;
    state.lexical_client = Arc::new(LexicalClient::new("fixture-key".to_owned(), lexical.uri()));
    // Live Markdown is read through the router's adapters.
    state.adapters = documents_outbound::adapters::ClientDocumentAdapters::new(
        LexicalClient::new("fixture-key".to_owned(), lexical.uri()),
        sync_service_client::SyncServiceClient::new(
            "unused-internal-key".to_owned(),
            "http://localhost/sync".to_owned(),
        ),
    );

    let mut repo = MockDocumentRepo::new();
    let formats = Arc::clone(&documents);
    repo.expect_get_persisted_document_content()
        .withf(|id| id == ID)
        .returning(move |_| {
            let location = match *formats.file_type.lock().unwrap() {
                Some(FileType::Pdf) => DocumentContentLocation::ObjectStorage,
                Some(FileType::Docx) => DocumentContentLocation::ConvertedPdf,
                _ => panic!("unsupported document reached object storage"),
            };
            Box::pin(std::future::ready(Ok(Some(DocumentContent::ready(
                location,
            )))))
        });
    repo.expect_get_latest_document_version_id()
        .returning(|_| Box::pin(std::future::ready(Ok((43, true)))));
    repo.expect_get_document_version_id()
        .returning(|_| Box::pin(std::future::ready(Ok((42, true)))));
    repo.expect_unedited_docx_version()
        .returning(|_| Box::pin(std::future::ready(Ok(Some(42)))));

    let pdf = Arc::new(PrivatePdfService::new(repo, PdfBytes).with_private_uploads(true));
    state.private_pdf_reads = Some(pdf.clone());
    let without_parser = router_for(state.clone());
    let processor = TextProcessor::default();
    state.private_text_reads = Some(Arc::new(PrivateTextService::new(
        pdf,
        documents.clone(),
        state.access_service.clone(),
        processor.clone(),
    )));
    let router = router_for(state);

    for (kind, expected) in [
        (FileType::Md, Some("# Live edit")),
        (FileType::Pdf, Some("PDF plaintext")),
        (FileType::Docx, Some("Word preview plaintext")),
        (FileType::Png, None),
    ] {
        *documents.file_type.lock().unwrap() = Some(kind);
        let request = with_jwt(Request::get(TEXT_ROUTE))
            .body(Body::empty())
            .unwrap();
        assert_eq!(
            send(&router, request).await,
            (StatusCode::OK, json!({"text": expected}))
        );
    }
    *documents.file_type.lock().unwrap() = Some(FileType::Pdf);
    let request = with_jwt(Request::get(TEXT_ROUTE))
        .body(Body::empty())
        .unwrap();
    assert_eq!(
        send(&without_parser, request).await,
        (StatusCode::OK, json!({"text": null}))
    );

    let signed_out = Request::get(TEXT_ROUTE).body(Body::empty()).unwrap();
    assert!(send_status(&router, signed_out).await.is_client_error());
    let program = with_jwt(Request::get(TEXT_ROUTE))
        .header(CODE_EXECUTION_HEADER, "1")
        .body(Body::empty())
        .unwrap();
    assert!(send_status(&router, program).await.is_client_error());
    access.deny_document_access();
    let denied = with_jwt(Request::get(TEXT_ROUTE))
        .body(Body::empty())
        .unwrap();
    assert!(send_status(&router, denied).await.is_client_error());
    assert!(documents.get_text_calls.lock().unwrap().is_empty());
    assert_eq!(
        *processor.calls.lock().unwrap(),
        [
            Bytes::from_static(ORIGINAL_PDF),
            Bytes::from_static(CONVERTED_DOCX)
        ]
    );
}
