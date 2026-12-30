//! Only the isolated preview service may visit public sites in a workspace.

use std::{collections::HashMap, time::Duration};

use macro_auth::constant::{INTERNAL_API_KEY_HEADER, INTERNAL_MACRO_USER_ID_HEADER};
use reqwest::{
    Client, Url,
    header::{HeaderMap, HeaderName, HeaderValue},
};
use unfurl_core::{
    models::{GetUnfurlResponse, UnfurlErr},
    ports::UnfurlService,
    service::UnfurlServiceImpl,
};
use unfurl_outbound::ReqwestUnfurlFetcher;

/// Whom the preview service sees asking. It admits an internal caller only for
/// a user, and population runs for no one person, so this names nobody: the
/// `.invalid` domain can never hold an account.
const BACKGROUND_USER_ID: &str = "macro|crm-homepage@workspace.invalid";

/// One fetch path for live population, backfill, and retry work.
pub enum CrmHomepage {
    /// Existing hosted fetcher with per-hop DNS checks.
    Hosted(UnfurlServiceImpl<ReqwestUnfurlFetcher>),
    /// Mail installed without the preview component.
    Unavailable,
    /// A fixed cluster endpoint, never a URL supplied by a contact.
    Workspace { client: Client, endpoint: Url },
}

impl CrmHomepage {
    /// Require a bare same-namespace service name. Reject hosted URL defaults,
    /// embedded credentials, paths, and alternate ports at startup.
    ///
    /// `internal_key` is what the preview service admits our services by. The
    /// client follows no redirect, so no other host can receive it.
    pub fn workspace(base: &str, internal_key: &str) -> anyhow::Result<Self> {
        let mut endpoint =
            Url::parse(base).map_err(|_| anyhow::anyhow!("invalid unfurl origin"))?;
        anyhow::ensure!(
            endpoint.scheme() == "http"
                && endpoint.domain().is_some_and(|host| !host.contains('.'))
                && endpoint.port() == Some(8080)
                && base == endpoint.origin().ascii_serialization(),
            "expected the workspace unfurl service origin"
        );
        endpoint.set_path("/unfurl");
        let mut key = HeaderValue::from_str(internal_key)
            .map_err(|_| anyhow::anyhow!("invalid internal key"))?;
        key.set_sensitive(true);
        let client = Client::builder()
            .default_headers(HeaderMap::from_iter([
                (HeaderName::from_static(INTERNAL_API_KEY_HEADER), key),
                (
                    HeaderName::from_static(INTERNAL_MACRO_USER_ID_HEADER),
                    HeaderValue::from_static(BACKGROUND_USER_ID),
                ),
            ]))
            .no_proxy()
            .redirect(reqwest::redirect::Policy::none())
            .retry(reqwest::retry::never())
            .connect_timeout(Duration::from_secs(2))
            .timeout(Duration::from_secs(10))
            .build()?;
        Ok(Self::Workspace { client, endpoint })
    }
}

impl UnfurlService for CrmHomepage {
    #[tracing::instrument(name = "crm.homepage", skip_all)]
    async fn unfurl(&self, url: &str) -> Result<GetUnfurlResponse, UnfurlErr> {
        match self {
            Self::Hosted(service) => service.unfurl(url).await,
            Self::Unavailable => Err(anyhow::anyhow!("homepage previews not installed").into()),
            Self::Workspace { client, endpoint } => fetch_homepage(client, endpoint, url)
                .await
                .map_err(Into::into),
        }
    }

    #[tracing::instrument(name = "crm.homepage.tags", skip_all)]
    async fn meta_tags(&self, url: &str) -> Result<HashMap<String, String>, UnfurlErr> {
        match self {
            Self::Hosted(service) => service.meta_tags(url).await,
            Self::Unavailable => Err(anyhow::anyhow!("homepage previews not installed").into()),
            Self::Workspace { client, endpoint } => {
                let preview = fetch_homepage(client, endpoint, url).await?;
                Ok(preview_tags(url, preview))
            }
        }
    }
}

/// The tags a page's preview was made of. The private preview service answers
/// with the finished preview, so its title is the page's own title tag: a page
/// without one repeats the address, which names no company.
fn preview_tags(url: &str, preview: GetUnfurlResponse) -> HashMap<String, String> {
    [
        ("title", Some(preview.title).filter(|title| title != url)),
        ("property:og:description", preview.description),
        ("property:og:image", preview.image_url),
        ("favicon", preview.favicon_url),
    ]
    .into_iter()
    .filter_map(|(tag, value)| Some((tag.to_owned(), value?)))
    .collect()
}

async fn fetch_homepage(
    client: &Client,
    endpoint: &Url,
    url: &str,
) -> anyhow::Result<GetUnfurlResponse> {
    // The resolver supplies https://{domain}. Reject anything else before
    // forwarding it, even if a URL parser would normalize it to a homepage.
    let domain = url.strip_prefix("https://").unwrap_or_default();
    anyhow::ensure!(
        domain.len() <= 253
            && domain.contains('.')
            && domain.split('.').all(|label| {
                (1..=63).contains(&label.len())
                    && !label.starts_with('-')
                    && !label.ends_with('-')
                    && label
                        .bytes()
                        .all(|b| b.is_ascii_alphanumeric() || b == b'-')
            })
            && Url::parse(url).is_ok_and(|parsed| parsed.domain().is_some()),
        "invalid company homepage"
    );
    let mut endpoint = endpoint.clone();
    endpoint.query_pairs_mut().append_pair("url", url);
    let mut headers = HeaderMap::new();
    macro_tower_layers::inject_trace_headers(&mut headers);
    let mut response = client
        .get(endpoint)
        .headers(headers)
        .send()
        .await
        .map_err(reqwest::Error::without_url)?;
    anyhow::ensure!(response.status() == 200, "homepage lookup failed");
    let mut body = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(reqwest::Error::without_url)?
    {
        anyhow::ensure!(body.len() + chunk.len() <= 65536, "oversized preview");
        body.extend_from_slice(&chunk);
    }
    let preview: GetUnfurlResponse = serde_json::from_slice(&body)?;
    anyhow::ensure!(preview.url == url, "unexpected homepage in preview");
    Ok(preview)
}
