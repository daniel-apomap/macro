//! The sync side's provider reads ([`CalDavCalendarReader`]): discovery,
//! change listings and normalized resources. Errors carry fixed messages,
//! never provider text.

use super::discovery::{self, DiscoveryError};
use super::http::{
    CalDavAuth, CalDavError, CalDavHttp, Fetched, MAX_DISCOVERY_BYTES, ServerOrigin,
    collection_path, member_of,
};
use super::xml::PROPFIND_STATE;
use crate::domain::caldav::normalize::{self, NormalizeContext, Normalized};
use crate::domain::caldav::{
    CalDavAccountFacts, CalDavCalendarReader, CalDavRead, CollectionState, Member, SyncPage,
};
use crate::domain::models::{OccurrenceRange, ProviderCalendarTarget};
use crate::domain::ports::{CalendarProviderError, CalendarProviderErrorKind};

#[cfg(test)]
mod test;

/// The unreadable field of an href that is not a member of its collection.
const HREF_FIELD: &str = "href";
/// The unreadable field of a resource over the size limit.
const SIZE_FIELD: &str = "resource.size";

/// Reads CalDAV collections for the sync over one shared [`CalDavHttp`].
#[derive(Debug, Clone)]
pub struct CalDavReader {
    http: CalDavHttp,
}

impl CalDavReader {
    /// A reader over the process's CalDAV client.
    pub fn new(http: CalDavHttp) -> Self {
        Self { http }
    }

    fn connect(&self, auth: &str, origin: &str) -> Result<(ServerOrigin, CalDavAuth), CalDavError> {
        let server = self.http.origins().server_of(origin)?;
        let auth = CalDavAuth::from_header(auth)?;
        Ok((server, auth))
    }

    /// One result per href: `None` for a resource too large to read. Uses
    /// `calendar-multiget`, and reads each member on its own when the
    /// server refuses the report or answers it unreadably.
    async fn fetch(
        &self,
        server: &ServerOrigin,
        auth: &CalDavAuth,
        collection: &str,
        hrefs: &[String],
    ) -> Result<Vec<Option<Fetched>>, CalDavError> {
        if hrefs.is_empty() {
            return Ok(Vec::new());
        }
        match self.http.multiget(server, auth, collection, hrefs).await {
            Ok(fetched) => return Ok(fetched.into_iter().map(Some).collect()),
            Err(CalDavError::Refused | CalDavError::Unsupported) => {}
            Err(error) => return Err(error),
        }

        let mut fetched = Vec::with_capacity(hrefs.len());
        for href in hrefs {
            match self.http.get(server, auth, collection, href).await {
                Ok(resource) => fetched.push(Some(resource)),
                Err(CalDavError::Unsupported) => fetched.push(None),
                Err(error) => return Err(error),
            }
        }
        Ok(fetched)
    }
}

impl CalDavCalendarReader for CalDavReader {
    const READER_REVISION: i16 = 1;

    async fn discover(
        &self,
        auth: &str,
        origin: &str,
        collection: &str,
    ) -> Result<CalDavAccountFacts, CalendarProviderError> {
        let (server, auth) = self.connect(auth, origin).map_err(provider_error)?;
        discovery::discover(&self.http, &server, &auth, collection)
            .await
            .map_err(discovery_error)
    }

    async fn collection_state(
        &self,
        auth: &str,
        origin: &str,
        target: &ProviderCalendarTarget,
    ) -> Result<CollectionState, CalendarProviderError> {
        let (server, auth) = self.connect(auth, origin).map_err(provider_error)?;
        let collection =
            collection_path(&server, &target.provider_calendar_id).map_err(provider_error)?;
        let listing = self
            .http
            .propfind(
                &server,
                &auth,
                &collection,
                "0",
                PROPFIND_STATE.as_bytes().to_vec(),
                MAX_DISCOVERY_BYTES,
            )
            .await
            .map_err(provider_error)?;

        // The collection's own response; a server answering Depth 0 with
        // one response may spell its href differently.
        let mut responses = listing.responses;
        let position = responses.iter().position(|response| {
            server
                .path_of(&response.href)
                .is_ok_and(|path| path.trim_end_matches('/') == collection.trim_end_matches('/'))
        });
        let own = match position {
            Some(index) => responses.into_iter().nth(index),
            None if responses.len() == 1 => responses.pop(),
            None => None,
        };
        let props = own.map(|response| response.props).unwrap_or_default();
        Ok(CollectionState {
            ctag: props.ctag,
            sync_token: props.sync_token,
        })
    }

    async fn changes(
        &self,
        auth: &str,
        origin: &str,
        target: &ProviderCalendarTarget,
        token: Option<&str>,
    ) -> Result<SyncPage, CalendarProviderError> {
        let (server, auth) = self.connect(auth, origin).map_err(provider_error)?;
        self.http
            .sync_collection(&server, &auth, &target.provider_calendar_id, token)
            .await
            .map_err(provider_error)
    }

    async fn window(
        &self,
        auth: &str,
        origin: &str,
        target: &ProviderCalendarTarget,
        range: &OccurrenceRange,
    ) -> Result<Vec<Member>, CalendarProviderError> {
        let (server, auth) = self.connect(auth, origin).map_err(provider_error)?;
        self.http
            .query_window(&server, &auth, &target.provider_calendar_id, range)
            .await
            .map_err(provider_error)
    }

    async fn read(
        &self,
        auth: &str,
        origin: &str,
        target: &ProviderCalendarTarget,
        ctx: &NormalizeContext,
        hrefs: &[String],
    ) -> Result<Vec<(String, CalDavRead)>, CalendarProviderError> {
        let (server, auth) = self.connect(auth, origin).map_err(provider_error)?;
        let collection =
            collection_path(&server, &target.provider_calendar_id).map_err(provider_error)?;

        // An href outside the collection is unreadable on its own rather
        // than failing the batch.
        let members: Vec<bool> = hrefs
            .iter()
            .map(|href| {
                server
                    .path_of(href)
                    .and_then(|path| member_of(&collection, &path))
                    .is_ok()
            })
            .collect();
        let valid: Vec<String> = hrefs
            .iter()
            .zip(&members)
            .filter(|(_, member)| **member)
            .map(|(href, _)| href.clone())
            .collect();
        let mut fetched = self
            .fetch(&server, &auth, &collection, &valid)
            .await
            .map_err(provider_error)?
            .into_iter();

        let mut results = Vec::with_capacity(hrefs.len());
        for (href, member) in hrefs.iter().zip(members) {
            let read = if member {
                match fetched.next() {
                    Some(resource) => read_of(resource, ctx, target),
                    None => CalDavRead::Unreadable {
                        etag: None,
                        field: HREF_FIELD.to_owned(),
                    },
                }
            } else {
                CalDavRead::Unreadable {
                    etag: None,
                    field: HREF_FIELD.to_owned(),
                }
            };
            results.push((href.clone(), read));
        }
        Ok(results)
    }
}

/// A fetched resource normalized for the sync.
fn read_of(
    fetched: Option<Fetched>,
    ctx: &NormalizeContext,
    target: &ProviderCalendarTarget,
) -> CalDavRead {
    let resource = match fetched {
        None => {
            return CalDavRead::Unreadable {
                etag: None,
                field: SIZE_FIELD.to_owned(),
            };
        }
        Some(Fetched::Missing(_)) => return CalDavRead::Gone,
        Some(Fetched::Found(resource)) => resource,
    };

    let etag = resource.etag.as_ref().map(|tag| tag.as_str().to_owned());
    let normalized = normalize::normalize_bytes(
        &resource.body,
        &resource.href,
        etag.as_deref(),
        ctx,
        target,
    );
    match normalized {
        Ok(Normalized::Event(event)) => {
            let event = *event;
            CalDavRead::Refreshed {
                etag,
                ical_uid: event.upsert.event.ical_uid.clone(),
                upsert: Box::new(event.upsert),
                skipped: event.skipped,
            }
        }
        Ok(Normalized::NotAnEvent) => CalDavRead::NotAnEvent { etag },
        Err(unreadable) => CalDavRead::Unreadable {
            etag,
            field: unreadable.field,
        },
    }
}

/// A transport failure as the provider port reports it, with a fixed
/// message. A 404 on the collection is exactly `collection_gone`, which
/// the sync answers with a new discovery.
pub fn provider_error(error: CalDavError) -> CalendarProviderError {
    use CalendarProviderErrorKind as Kind;

    let (kind, message) = match error {
        CalDavError::Unauthorized => (Kind::ReauthRequired, "caldav_unauthorized"),
        // The port has no throttled kind; the sync's backoff paces the retry.
        CalDavError::Throttled(_) => (Kind::Transient, "caldav_throttled"),
        CalDavError::CollectionGone => (Kind::Permanent, "collection_gone"),
        CalDavError::Forbidden => (Kind::Permanent, "caldav_forbidden"),
        CalDavError::Refused => (Kind::Permanent, "caldav_refused"),
        CalDavError::Redirect(_) => (Kind::Permanent, "caldav_redirect"),
        CalDavError::Address => (Kind::Permanent, "caldav_address"),
        CalDavError::Unsupported => (Kind::Permanent, "caldav_unsupported"),
        CalDavError::SyncTokenExpired => (Kind::SyncTokenExpired, "caldav_sync_token_expired"),
        CalDavError::Transient => (Kind::Transient, "caldav_unavailable"),
        CalDavError::Missing => (Kind::Permanent, "caldav_missing"),
        CalDavError::Conflict => (Kind::Transient, "caldav_conflict"),
    };
    CalendarProviderError::new(kind, message)
}

fn discovery_error(error: DiscoveryError) -> CalendarProviderError {
    use CalendarProviderErrorKind as Kind;

    let (kind, message) = match error {
        DiscoveryError::Rejected => (Kind::ReauthRequired, "caldav_rejected"),
        DiscoveryError::Unreachable => (Kind::Transient, "caldav_unreachable"),
        DiscoveryError::NotWritable => (Kind::Permanent, "caldav_not_writable"),
        DiscoveryError::Refused => (Kind::Permanent, "caldav_refused"),
    };
    CalendarProviderError::new(kind, message)
}
