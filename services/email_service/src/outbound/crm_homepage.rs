//! Only the isolated preview service may visit public sites in a workspace.

use std::time::Duration;

use reqwest::{Client, Url};
use unfurl_core::{
    models::{GetUnfurlResponse, UnfurlErr},
    ports::UnfurlService,
    service::UnfurlServiceImpl,
};
use unfurl_outbound::ReqwestUnfurlFetcher;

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
    pub fn workspace(base: &str) -> anyhow::Result<Self> {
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
        let client = Client::builder()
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
    let mut headers = reqwest::header::HeaderMap::new();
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
