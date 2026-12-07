//! WebDAV transport for CalDAV collections: the origin allowlist, request
//! addressing, bounded bodies and status classification.
//!
//! Nothing here logs or returns a URL, href, body or credential: errors are
//! fixed kinds, so a provider's text never reaches logs or users.

use std::time::Duration;

use reqwest::{
    Client, Method, Response, StatusCode, Url,
    header::{
        CONTENT_TYPE, ETAG, HeaderMap, HeaderName, HeaderValue, IF_MATCH, IF_NONE_MATCH, LOCATION,
        RETRY_AFTER,
    },
};

mod requests;
#[cfg(test)]
mod test;

pub use requests::{
    Fetched, FetchedResource, MULTIGET_BATCH, PutOutcome, ResourceRef, collection_path,
};

/// Largest multistatus answer accepted from a listing.
pub const MAX_MULTISTATUS_BYTES: usize = 4 * 1024 * 1024;
/// Largest single calendar object resource.
pub const MAX_OBJECT_BYTES: usize = 2 * 1024 * 1024;
/// Largest calendar-multiget answer before the batch is split.
pub const MAX_MULTIGET_BYTES: usize = 8 * 1024 * 1024;
/// Largest discovery answer.
pub const MAX_DISCOVERY_BYTES: usize = 256 * 1024;

/// Longest `Retry-After` honored; a longer one is clamped.
const MAX_RETRY_AFTER: Duration = Duration::from_secs(15 * 60);
const REQUEST_TIMEOUT: Duration = Duration::from_secs(12);
const CONNECT_TIMEOUT: Duration = Duration::from_secs(5);
const USER_AGENT: &str = "macro-calendar/1";

/// Why a CalDAV request failed. Variants carry no provider text, URL or body.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum CalDavError {
    /// The address is outside the allowed origins, or not a well-formed
    /// collection or member path.
    #[error("invalid CalDAV address")]
    Address,
    /// The provider rejected the credentials (401).
    #[error("CalDAV credentials rejected")]
    Unauthorized,
    /// The provider refused access to the collection (403).
    #[error("CalDAV access denied")]
    Forbidden,
    /// The collection no longer exists (404 or 410 on a collection).
    #[error("CalDAV collection gone")]
    CollectionGone,
    /// The member resource does not exist (404 on a member).
    #[error("CalDAV resource missing")]
    Missing,
    /// A conditional write's precondition no longer holds (412).
    #[error("CalDAV resource changed")]
    Conflict,
    /// The sync token is no longer valid (409, or 403 with `valid-sync-token`).
    #[error("CalDAV sync token expired")]
    SyncTokenExpired,
    /// The provider asked to slow down (429 or 503).
    #[error("CalDAV provider throttled")]
    Throttled(Option<Duration>),
    /// The provider answered with a redirect, which is never followed
    /// implicitly. Discovery follows one same-origin `Location` itself.
    #[error("CalDAV provider redirected")]
    Redirect(Option<String>),
    /// An answer exceeded its size limit, was malformed, or lacked a value
    /// the protocol requires.
    #[error("unsupported CalDAV response")]
    Unsupported,
    /// The request failed in transport, timed out, or the provider answered
    /// with a server error.
    #[error("CalDAV request failed")]
    Transient,
    /// The provider answered with an unexpected client error.
    #[error("CalDAV request refused")]
    Refused,
}

/// Whether a request addresses a collection or one of its members; the same
/// 404 means a deleted calendar for one and a deleted event for the other.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Addressed {
    /// A principal, calendar home or calendar collection.
    Collection,
    /// A calendar object resource.
    Member,
}

/// The origins (`scheme://host[:port]`) CalDAV may reach. Configuration, not
/// hard-coded hosts: providers are added or removed by deployment settings.
#[derive(Debug, Clone, Default)]
pub struct AllowedOrigins {
    origins: Vec<Url>,
    allow_http: bool,
}

impl AllowedOrigins {
    /// Parse a comma-separated origin list. `http` origins are accepted only
    /// when `allow_http` is set, which composition allows for the local lab
    /// alone. Each entry must be a bare origin without path, userinfo,
    /// query or fragment.
    pub fn parse(list: &str, allow_http: bool) -> Result<Self, CalDavError> {
        let mut origins = Vec::new();
        for entry in list.split(',').map(str::trim).filter(|e| !e.is_empty()) {
            let url = Url::parse(entry).map_err(|_| CalDavError::Address)?;
            let scheme_ok = url.scheme() == "https" || (allow_http && url.scheme() == "http");
            let bare = url.username().is_empty()
                && url.password().is_none()
                && url.query().is_none()
                && url.fragment().is_none()
                && url.path() == "/"
                && url.host_str().is_some();
            if !scheme_ok || !bare {
                return Err(CalDavError::Address);
            }
            origins.push(url);
        }
        Ok(Self {
            origins,
            allow_http,
        })
    }

    /// Whether no origin is allowed, which leaves CalDAV disabled.
    pub fn is_empty(&self) -> bool {
        self.origins.is_empty()
    }

    /// The allowed origin `url` belongs to, as a [`ServerOrigin`].
    pub fn server_of(&self, url: &str) -> Result<ServerOrigin, CalDavError> {
        let url = Url::parse(url).map_err(|_| CalDavError::Address)?;
        if !url.username().is_empty() || url.password().is_some() {
            return Err(CalDavError::Address);
        }
        self.origins
            .iter()
            .find(|allowed| allowed.origin() == url.origin())
            .map(|allowed| ServerOrigin(allowed.clone()))
            .ok_or(CalDavError::Address)
    }
}

/// One allowed CalDAV server origin, obtained only from [`AllowedOrigins`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ServerOrigin(Url);

impl ServerOrigin {
    /// The origin as stored with the credentials (`https://host[:port]`).
    pub fn as_str(&self) -> &str {
        self.0.as_str().trim_end_matches('/')
    }

    /// Resolve a provider-supplied href (absolute or path) to a validated
    /// path on this origin.
    pub fn path_of(&self, href: &str) -> Result<String, CalDavError> {
        let url = self.0.join(href).map_err(|_| CalDavError::Address)?;
        if url.origin() != self.0.origin()
            || !url.username().is_empty()
            || url.password().is_some()
            || url.query().is_some()
            || url.fragment().is_some()
        {
            return Err(CalDavError::Address);
        }
        let path = url.path().to_owned();
        check_path(&path)?;
        Ok(path)
    }

    fn url(&self, path: &str) -> Result<Url, CalDavError> {
        check_path(path)?;
        let url = self.0.join(path).map_err(|_| CalDavError::Address)?;
        if url.origin() != self.0.origin() || url.path() != path {
            return Err(CalDavError::Address);
        }
        Ok(url)
    }
}

/// Reject paths that could leave their collection once a server decodes them.
fn check_path(path: &str) -> Result<(), CalDavError> {
    let lower = path.to_ascii_lowercase();
    let escapes = ["%2f", "%5c", "%00", "%25"];
    let bad = !path.starts_with('/')
        || path.contains("/../")
        || path.ends_with("/..")
        || path.contains("/./")
        || path.contains('\\')
        || path.contains('?')
        || path.contains('#')
        || escapes.iter().any(|escape| lower.contains(escape));
    if bad {
        return Err(CalDavError::Address);
    }
    Ok(())
}

/// Check `member` is a direct child of `collection` (both validated paths),
/// as RFC 4791 requires of calendar object resources.
pub fn member_of(collection: &str, member: &str) -> Result<(), CalDavError> {
    let name = member
        .strip_prefix(collection)
        .ok_or(CalDavError::Address)?;
    if !collection.ends_with('/') || name.is_empty() || name.contains('/') {
        return Err(CalDavError::Address);
    }
    Ok(())
}

/// The `Authorization` header value for one account. The value is marked
/// sensitive so HTTP tracing never prints it, and `Debug` redacts it.
#[derive(Clone)]
pub struct CalDavAuth(HeaderValue);

impl std::fmt::Debug for CalDavAuth {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("CalDavAuth(<redacted>)")
    }
}

impl CalDavAuth {
    /// Wrap a complete header value (`Basic base64(user:password)`), as the
    /// calendar token provider mints it.
    pub fn from_header(value: &str) -> Result<Self, CalDavError> {
        let mut value = HeaderValue::from_str(value).map_err(|_| CalDavError::Address)?;
        value.set_sensitive(true);
        Ok(Self(value))
    }
}

/// A single strong ETag, never a wildcard, list or weak validator.
#[derive(Clone, PartialEq, Eq)]
pub struct EntityTag(HeaderValue);

impl std::fmt::Debug for EntityTag {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("EntityTag(..)")
    }
}

impl EntityTag {
    /// Parse a strong ETag; `None` for weak or malformed ones, which a
    /// conditional write cannot use.
    pub fn strong(tag: &str) -> Option<Self> {
        let inner = tag.strip_prefix('"')?.strip_suffix('"')?;
        let valid = inner
            .bytes()
            .all(|b| b == 0x21 || (0x23..=0x7e).contains(&b) || b >= 0x80);
        if !valid {
            return None;
        }
        HeaderValue::from_str(tag).ok().map(Self)
    }

    /// The tag text to persist with the resource.
    pub fn as_str(&self) -> &str {
        self.0.to_str().unwrap_or_default()
    }
}

/// The parts of an answer the CalDAV layer reads.
#[derive(Debug, Default)]
pub struct DavReply {
    /// The response status.
    pub status: u16,
    /// The ETag header as sent, strong or not.
    pub etag: Option<String>,
    /// The `Location` header.
    pub location: Option<String>,
    /// RFC 6638 `Schedule-Tag`.
    pub schedule_tag: Option<String>,
    /// The `DAV` compliance header.
    pub dav: Option<String>,
    /// The body, bounded by the request's limit.
    pub body: Vec<u8>,
}

/// One request's description.
pub struct DavRequest<'a> {
    /// HTTP method (`PROPFIND`, `REPORT`, `GET`, `PUT`, `DELETE`, `OPTIONS`).
    pub method: Method,
    /// Validated path on the server origin.
    pub path: &'a str,
    /// What the path names, for status classification.
    pub addressed: Addressed,
    /// The `Depth` header, when the method takes one.
    pub depth: Option<&'static str>,
    /// Request body and its content type.
    pub body: Option<(&'static str, Vec<u8>)>,
    /// Conditional-write precondition.
    pub precondition: Precondition<'a>,
    /// Statuses that count as success.
    pub success: &'a [StatusCode],
    /// The body size limit.
    pub limit: usize,
}

/// A conditional-request header.
#[derive(Clone, Copy)]
pub enum Precondition<'a> {
    /// No precondition.
    None,
    /// `If-None-Match: *`: create only.
    Absent,
    /// `If-Match: <etag>`: replace or delete only this version.
    Matches(&'a EntityTag),
}

/// One HTTP client per process for every CalDAV account.
#[derive(Clone, Debug)]
pub struct CalDavHttp {
    client: Client,
    origins: AllowedOrigins,
}

impl CalDavHttp {
    /// Build the shared client: no proxy, no redirects, bounded timeouts, and
    /// https only unless the allowlist admits the local lab's http origins.
    pub fn new(origins: AllowedOrigins) -> Result<Self, CalDavError> {
        let client = Client::builder()
            .https_only(!origins.allow_http)
            .no_proxy()
            .redirect(reqwest::redirect::Policy::none())
            .timeout(REQUEST_TIMEOUT)
            .connect_timeout(CONNECT_TIMEOUT)
            .user_agent(USER_AGENT)
            .build()
            .map_err(|_| CalDavError::Transient)?;
        Ok(Self { client, origins })
    }

    /// The configured origins.
    pub fn origins(&self) -> &AllowedOrigins {
        &self.origins
    }

    /// Send one request and classify its answer. Only `request.success`
    /// statuses return `Ok`. The span records the method and status only.
    #[tracing::instrument(
        name = "caldav.request",
        skip_all,
        fields(method = %request.method, status = tracing::field::Empty)
    )]
    pub async fn send(
        &self,
        server: &ServerOrigin,
        auth: &CalDavAuth,
        request: DavRequest<'_>,
    ) -> Result<DavReply, CalDavError> {
        let url = server.url(request.path)?;
        let mut builder = self
            .client
            .request(request.method, url)
            .header(reqwest::header::AUTHORIZATION, auth.0.clone());
        if let Some(depth) = request.depth {
            builder = builder.header(HeaderName::from_static("depth"), depth);
        }
        builder = match request.precondition {
            Precondition::None => builder,
            Precondition::Absent => builder.header(IF_NONE_MATCH, "*"),
            Precondition::Matches(tag) => builder.header(IF_MATCH, tag.0.clone()),
        };
        if let Some((content_type, body)) = request.body {
            builder = builder.header(CONTENT_TYPE, content_type).body(body);
        }
        let response = builder.send().await.map_err(|_| CalDavError::Transient)?;
        let status = response.status();
        tracing::Span::current().record("status", status.as_u16());
        if request.success.contains(&status) {
            return read_reply(response, request.limit).await;
        }
        let headers = response.headers().clone();
        // Only a 403 can carry the sync-token precondition; read a small,
        // bounded body to tell it apart from a plain access refusal.
        let body = if status == StatusCode::FORBIDDEN {
            bounded_body(response, 16 * 1024).await.unwrap_or_default()
        } else {
            Vec::new()
        };
        Err(classify(status, &headers, request.addressed, &body))
    }
}

async fn read_reply(response: Response, limit: usize) -> Result<DavReply, CalDavError> {
    let headers = response.headers().clone();
    let text = |name: &HeaderName| {
        headers
            .get(name)
            .and_then(|value| value.to_str().ok())
            .map(str::to_owned)
    };
    let status = response.status().as_u16();
    let etag = text(&ETAG);
    let location = text(&LOCATION);
    let schedule_tag = text(&HeaderName::from_static("schedule-tag"));
    // Servers may split their compliance classes over several DAV headers.
    let dav: Vec<&str> = headers
        .get_all(HeaderName::from_static("dav"))
        .iter()
        .filter_map(|value| value.to_str().ok())
        .collect();
    let dav = (!dav.is_empty()).then(|| dav.join(", "));
    let body = bounded_body(response, limit).await?;
    Ok(DavReply {
        status,
        etag,
        location,
        schedule_tag,
        dav,
        body,
    })
}

/// Read at most `limit` bytes; a longer body is [`CalDavError::Unsupported`],
/// never a truncated document.
async fn bounded_body(mut response: Response, limit: usize) -> Result<Vec<u8>, CalDavError> {
    if response
        .content_length()
        .is_some_and(|length| length > limit as u64)
    {
        return Err(CalDavError::Unsupported);
    }
    let mut body = Vec::new();
    while let Some(bytes) = response
        .chunk()
        .await
        .map_err(|_| CalDavError::Transient)?
    {
        if bytes.len() > limit - body.len() {
            return Err(CalDavError::Unsupported);
        }
        body.extend_from_slice(&bytes);
    }
    Ok(body)
}

/// Map a non-success status to its error kind (plan §6.3).
pub fn classify(
    status: StatusCode,
    headers: &HeaderMap,
    addressed: Addressed,
    body: &[u8],
) -> CalDavError {
    match status {
        StatusCode::UNAUTHORIZED => CalDavError::Unauthorized,
        StatusCode::FORBIDDEN if contains(body, b"valid-sync-token") => {
            CalDavError::SyncTokenExpired
        }
        StatusCode::FORBIDDEN => CalDavError::Forbidden,
        StatusCode::CONFLICT => CalDavError::SyncTokenExpired,
        StatusCode::NOT_FOUND | StatusCode::GONE => match addressed {
            Addressed::Collection => CalDavError::CollectionGone,
            Addressed::Member => CalDavError::Missing,
        },
        StatusCode::PRECONDITION_FAILED => CalDavError::Conflict,
        StatusCode::TOO_MANY_REQUESTS | StatusCode::SERVICE_UNAVAILABLE => {
            CalDavError::Throttled(retry_after(headers))
        }
        status if status.is_redirection() => CalDavError::Redirect(
            headers
                .get(LOCATION)
                .and_then(|value| value.to_str().ok())
                .map(str::to_owned),
        ),
        status if status.is_server_error() => CalDavError::Transient,
        _ => CalDavError::Refused,
    }
}

fn contains(haystack: &[u8], needle: &[u8]) -> bool {
    haystack
        .windows(needle.len())
        .any(|window| window == needle)
}

/// `Retry-After` as delta-seconds or an HTTP date, clamped to 15 minutes.
fn retry_after(headers: &HeaderMap) -> Option<Duration> {
    let value = headers.get(RETRY_AFTER)?.to_str().ok()?.trim();
    let delay = match value.parse::<u64>() {
        Ok(seconds) => Duration::from_secs(seconds),
        Err(_) => {
            let at = chrono::DateTime::parse_from_rfc2822(value).ok()?;
            (at.with_timezone(&chrono::Utc) - chrono::Utc::now())
                .to_std()
                .unwrap_or_default()
        }
    };
    Some(delay.min(MAX_RETRY_AFTER))
}
