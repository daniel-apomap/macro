//! Normalize Macro static-file images before invoking a remote model.
//!
//! Normalized inline images carry a MIME type and work even with private URLs. This
//! adapter resolves only the configured static-file route. Other URLs retain
//! their ordinary provider behavior.

use std::sync::Arc;

use agent_loop::{AgentError, StreamPart};
use attachment::image::ImageData;
use attachment::{AttachmentContent, AttachmentPart, AttachmentService, Attachments};
use entity_kind::EntityType;
use futures::future::BoxFuture;
use macro_user_id::user_id::MacroUserIdStr;
use macro_uuid::Uuid;
use model_owner::Owner;
use non_empty::NonEmpty;
use static_file_service_client::StaticFileServiceClient;
use tokio::sync::mpsc;
use tracing::Instrument as _;
use url::Url;

use agent_inmem_core::engine::{TurnEngine, TurnRequest};

#[cfg(test)]
mod test;

/// A turn engine with Macro static-file images normalized and inlined.
///
/// The composition root supplies the browser-facing base URL and a reader
/// that can read the files internally. Resolution covers the whole
/// conversation, including prompts replayed after a process restart.
pub struct StaticFileAttachmentTurnEngine<S> {
    inner: Arc<dyn TurnEngine>,
    resolver: Arc<StaticFileImageResolver<S>>,
}

impl<S> StaticFileAttachmentTurnEngine<S> {
    /// Wrap `inner`, resolving images under `{public_base_url}/file/{uuid}`.
    ///
    /// The base must be an HTTP(S) URL without credentials, query or fragment.
    /// Only this configured origin is resolved; arbitrary external URLs are
    /// never fetched by this adapter.
    pub fn new(
        inner: Arc<dyn TurnEngine>,
        mut public_base_url: Url,
        service: S,
    ) -> anyhow::Result<Self> {
        anyhow::ensure!(
            matches!(public_base_url.scheme(), "http" | "https")
                && public_base_url.host_str().is_some()
                && public_base_url.username().is_empty()
                && public_base_url.password().is_none()
                && public_base_url.query().is_none()
                && public_base_url.fragment().is_none(),
            "static-file base must be an HTTP(S) URL without credentials, query or fragment"
        );
        public_base_url.set_path(&format!(
            "{}/file/",
            public_base_url.path().trim_end_matches('/')
        ));
        Ok(Self {
            inner,
            resolver: Arc::new(StaticFileImageResolver {
                file_base_url: public_base_url,
                service,
            }),
        })
    }
}

impl<S: ImageReader> TurnEngine for StaticFileAttachmentTurnEngine<S> {
    fn supported_models(&self) -> &[&str] {
        self.inner.supported_models()
    }

    fn release_session(&self, session_id: agent_session_core::model::AgentSessionId) {
        self.inner.release_session(session_id);
    }

    fn run_turn(&self, mut request: TurnRequest) -> mpsc::Receiver<Result<StreamPart, AgentError>> {
        let (parts, receiver) = mpsc::channel(256);
        let resolver = Arc::clone(&self.resolver);
        let inner = Arc::clone(&self.inner);
        let cancel = request.cancel.clone();
        tokio::spawn(
            async move {
                let turn = async {
                    // Before the engine starts, cancellation drops an in-flight
                    // attachment read without spending a model request.
                    let resolution = tokio::select! {
                        biased;
                        () = cancel.cancelled() => return,
                        result = resolver.resolve_request(&mut request) => result,
                    };
                    if let Err(error) = resolution {
                        let _ = parts.send(Err(AgentError::Other(error))).await;
                        return;
                    }
                    // The running engine owns cooperative cancellation. Drain
                    // its final tool results even after the token is cancelled.
                    let mut stream = inner.run_turn(request);
                    while let Some(part) = stream.recv().await {
                        if parts.send(part).await.is_err() {
                            break;
                        }
                    }
                };
                tokio::select! {
                    biased;
                    () = parts.closed() => cancel.cancel(),
                    () = turn => {},
                }
            }
            .in_current_span(),
        );
        receiver
    }
}

struct StaticFileImageResolver<S> {
    file_base_url: Url,
    service: S,
}

impl<S> StaticFileImageResolver<S> {
    /// Accept only canonical file identifiers beneath the configured route.
    /// Comparing the original URL also rejects paths normalized by parsing,
    /// such as literal or encoded traversal and backslash separators.
    fn file_id(&self, uri: &str) -> Option<Uuid> {
        let url = Url::parse(uri).ok()?;
        if url.origin() != self.file_base_url.origin()
            || url.as_str() != uri
            || !url.username().is_empty()
            || url.password().is_some()
            || url.query().is_some()
            || url.fragment().is_some()
        {
            return None;
        }
        let id = url.path().strip_prefix(self.file_base_url.path())?;
        let parsed = Uuid::parse_str(id).ok()?;
        (parsed.to_string() == id).then_some(parsed)
    }
}

impl<S: ImageReader> StaticFileImageResolver<S> {
    async fn resolve_request(&self, request: &mut TurnRequest) -> anyhow::Result<()> {
        // The last message is the current prompt. A missing historical upload
        // must not prevent the user from continuing with a new prompt.
        let count = request.messages.len();
        for (index, message) in request.messages.iter_mut().enumerate() {
            let Some(attachments) = message.attachments.take() else {
                continue;
            };
            let mut contents = attachments.into_parts().into_inner();
            for content in contents.iter_mut().flatten() {
                self.resolve_content(&request.owner, content, index + 1 < count)
                    .await?;
            }
            message.attachments = Some(Attachments::new(
                NonEmpty::new(contents).expect("resolving images preserves attachment count"),
            ));
        }
        Ok(())
    }

    fn resolve_content<'a>(
        &'a self,
        owner: &'a Owner,
        content: &'a mut AttachmentContent<'static>,
        historical: bool,
    ) -> BoxFuture<'a, anyhow::Result<()>> {
        Box::pin(async move {
            for index in 0..content.content.len() {
                let part = content.content.get_mut(index).expect("index is in bounds");
                match part {
                    AttachmentPart::Image(ImageData::StaticUrl(uri)) => {
                        let Some(file_id) = self.file_id(uri) else {
                            continue;
                        };
                        let user = owner.as_user().ok_or_else(|| {
                            anyhow::anyhow!(
                                "static-file image attachments require a user session owner"
                            )
                        })?;
                        *part = match self.service.read_image(user, file_id).await {
                            Ok(image) => AttachmentPart::Image(image),
                            Err(_) if historical => AttachmentPart::Content(
                                "An earlier attached image is unavailable. Ask for it again if needed."
                                    .to_owned(),
                            ),
                            Err(error) => return Err(error),
                        };
                    }
                    AttachmentPart::Child(child) => {
                        if let Ok(child) = child.as_mut() {
                            self.resolve_content(owner, child, historical).await?;
                        }
                    }
                    _ => {}
                }
            }
            Ok(())
        })
    }
}

trait ImageReader: Send + Sync + 'static {
    fn read_image(
        &self,
        user: &MacroUserIdStr<'_>,
        file_id: Uuid,
    ) -> impl Future<Output = anyhow::Result<ImageData>> + Send;
}

/// Private workspace uploads require the acting user on the file GET itself.
/// The public URL identifies the upload but is not a download credential.
pub struct PrivateImages(pub StaticFileServiceClient);

impl ImageReader for PrivateImages {
    #[tracing::instrument(name = "agent.read_private_image", skip_all, fields(%file_id), err)]
    async fn read_image(
        &self,
        user: &MacroUserIdStr<'_>,
        file_id: Uuid,
    ) -> anyhow::Result<ImageData> {
        // Same ceiling as the private static file service's MAX_UPLOAD_BYTES.
        const MAX_UPLOAD_BYTES: usize = 25 * 1024 * 1024;
        let bytes = self
            .0
            .read_file_bounded_as(&file_id.to_string(), user.as_ref(), MAX_UPLOAD_BYTES)
            .await?;
        tokio::task::spawn_blocking(move || ImageData::try_from_bytes(bytes.to_vec())).await?
    }
}

impl<S: AttachmentService> ImageReader for S {
    async fn read_image(
        &self,
        user: &MacroUserIdStr<'_>,
        file_id: Uuid,
    ) -> anyhow::Result<ImageData> {
        let entity = EntityType::StaticFile.with_entity_string(file_id.to_string());
        let entities = [&entity];
        let resolved = self
            .resolve_attachments(
                user.clone(),
                NonEmpty::new(entities.as_slice()).expect("one image reference"),
            )
            .await;
        let mut contents = resolved.into_parts().into_inner();
        anyhow::ensure!(
            contents.len() == 1,
            "static-file image resolution returned multiple files"
        );
        let content = contents
            .pop()
            .expect("one resolved file")
            .map_err(|error| {
                anyhow::anyhow!(
                    "could not read static-file image attachment: {}",
                    error.error
                )
            })?;
        let mut parts = content.content.into_inner();
        anyhow::ensure!(
            parts.len() == 1,
            "static-file image resolution returned multiple parts"
        );
        match parts.pop().expect("one resolved part") {
            AttachmentPart::Image(image @ ImageData::Base64(_)) => Ok(image),
            _ => anyhow::bail!("static-file image resolution did not return inline image content"),
        }
    }
}
