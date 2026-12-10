//! Executing a request that has already been decided.
//!
//! The dumbest adapter in the crate, deliberately. By the time a request
//! arrives here it is addressed at its upstream and stamped with the right
//! credential, so there is nothing left to decide and nothing here should look
//! like a decision.

use http_body_util::{BodyDataStream, BodyExt};
use url::Url;
use {connectors_outbound::guarded_http, connectors_outbound::guarded_http::AddressPolicy};

use agent_egress_core::error::EgressError;
use agent_egress_core::model::{BoxError, ConnectorCall, ProxyRequest, ProxyResponse};
use agent_egress_core::ports::Forwarder;

/// Forwards over a shared reqwest client.
pub struct ReqwestForwarder {
    policy: AddressPolicy,
    client: reqwest::Client,
    /// For the connector service, Macro's own: its origin was pinned when
    /// the call was resolved, so it is not address-guarded; no redirects.
    connector_client: reqwest::Client,
    /// The one loopback origin also reached, and the client that may.
    loopback: Option<(url::Origin, reqwest::Client)>,
}

impl ReqwestForwarder {
    /// Build the forwarder.
    ///
    /// Three settings are load-bearing:
    ///
    /// - [`guarded_http::client_builder`]: outside local development only
    ///   public addresses are reached, judged on the address connected to,
    ///   since a custom server's URL is whatever its owner typed.
    /// - no redirects. reqwest follows up to ten redirects by
    ///   default, which would replay a request - stamped credential and all -
    ///   at whatever host the response named. A redirect is the upstream's
    ///   answer and belongs to the caller, who can decide about it. The
    ///   connector service is no exception: the egress proxy only ever
    ///   forwards its MCP paths (`/proxy/<provider>/mcp/<server>`), and a
    ///   vendor's pre-signed download comes back inside a tool result
    ///   (`download_url`) for the agent to GET itself, not as a 3xx. Only
    ///   Macro's own API calls follow a vendor redirect, credentials
    ///   stripped (`connectors_outbound`'s `connector::redirects`).
    /// - no timeout. `Client::timeout` bounds the *whole* request including the
    ///   response body, and both bodies here are long-lived by design: an MCP
    ///   event stream stays open for a tool call, a packfile takes as long as
    ///   the repository is big.
    pub fn new(policy: AddressPolicy) -> Result<Self, EgressError> {
        let connector_client = reqwest::Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .map_err(|error| {
                EgressError::Internal(rootcause::report!(
                    "could not build the connector http client: {error}"
                ))
            })?;

        Ok(Self {
            policy,
            client: client(policy)?,
            connector_client,
            loopback: None,
        })
    }

    /// Also reach `url`'s origin, which must be a loopback address: the
    /// process's own listener, where a self-hosted deployment serves Macro's
    /// MCP server to its sessions. Only that exact scheme, host and port skip
    /// the address policy; every other private address is still refused, and
    /// no custom server can name it, since those must be `https`.
    pub fn with_loopback_origin(mut self, url: &Url) -> Result<Self, EgressError> {
        self.loopback = Some((loopback_origin(url)?, client(AddressPolicy::AnyAddress)?));
        Ok(self)
    }
}

fn client(policy: AddressPolicy) -> Result<reqwest::Client, EgressError> {
    guarded_http::client_builder(policy)
        .build()
        .map_err(|error| {
            EgressError::Internal(rootcause::report!(
                "could not build the egress http client: {error}"
            ))
        })
}

/// `url`'s origin, if its host is a loopback address literal. A name never
/// qualifies: what it resolves to is not this process's to decide.
pub(crate) fn loopback_origin(url: &Url) -> Result<url::Origin, EgressError> {
    let loopback = match url.host() {
        Some(url::Host::Ipv4(address)) => address.is_loopback(),
        Some(url::Host::Ipv6(address)) => address.is_loopback(),
        Some(url::Host::Domain(_)) | None => false,
    };
    if !loopback {
        return Err(EgressError::Internal(rootcause::report!(
            "{url} is not a loopback address"
        )));
    }
    Ok(url.origin())
}

impl Forwarder for ReqwestForwarder {
    #[tracing::instrument(skip_all, err, fields(
        method = %request.method(),
        host = request.uri().host(),
        status = tracing::field::Empty,
    ))]
    async fn forward(&self, mut request: ProxyRequest) -> Result<ProxyResponse, EgressError> {
        let connector_call = request.extensions().get::<ConnectorCall>().is_some();
        if connector_call {
            // Macro's own service joins this trace; third parties get none.
            macro_tower_layers::inject_trace_headers(request.headers_mut());
        }
        // Streamed both ways. `wrap_stream` rather than `Body::wrap` because
        // the latter wants a `Sync` body and a request body arriving off a
        // socket is not one; the cost is trailers, which neither MCP nor git
        // sends.
        let request = request.map(|body| reqwest::Body::wrap_stream(BodyDataStream::new(body)));
        let request = reqwest::Request::try_from(request).map_err(|error| {
            EgressError::Internal(rootcause::report!("request is not sendable: {error}"))
        })?;

        let client = if connector_call {
            &self.connector_client
        } else {
            match &self.loopback {
                Some((origin, client)) if request.url().origin() == *origin => client,
                _ => {
                    guarded_http::check_url(self.policy, request.url()).map_err(|error| {
                        EgressError::Upstream(rootcause::report!(error).into())
                    })?;
                    &self.client
                }
            }
        };
        let response = client.execute(request).await.map_err(|error| {
            EgressError::Upstream(rootcause::report!(
                "upstream did not answer: {}",
                with_causes(&error.without_url())
            ))
        })?;
        tracing::Span::current().record("status", response.status().as_u16());

        // Statuses pass through untouched, including failures: MCP and git both
        // use them semantically, and swallowing a 401 into an error of our own
        // is how a caller ends up with an unexplained hang.
        let response: http::Response<reqwest::Body> = response.into();

        Ok(response.map(|body| {
            body.map_err(|error| Box::new(error) as BoxError)
                .boxed_unsync()
        }))
    }
}

/// Why a send failed, as fixed words: reqwest's own `Display` stops at
/// "error sending request" and leaves out why (refused, reset, timed out),
/// which is the part anyone debugging needs. The causes' own text is left
/// out: it can quote what the peer sent (a TLS certificate's names, an HTTP/2
/// GOAWAY's debug data). Callers drop the URL first: a custom server's
/// URL is whatever its owner typed, query credentials included, and the span
/// already names its host.
fn with_causes(error: &reqwest::Error) -> String {
    let stage = if error.is_timeout() {
        "timed out"
    } else if error.is_connect() {
        "could not connect"
    } else {
        "failed"
    };
    let io = std::iter::successors(std::error::Error::source(error), |cause| cause.source())
        .find_map(|cause| cause.downcast_ref::<std::io::Error>());
    match io {
        Some(io) => format!("{error}: {stage}: {}", io.kind()),
        None => format!("{error}: {stage}"),
    }
}

#[cfg(test)]
mod test;
