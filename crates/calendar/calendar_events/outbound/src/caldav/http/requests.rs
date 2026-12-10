//! CalDAV requests over the transport: discovery `PROPFIND`s, listings,
//! reads and conditional writes. Every href a server returns is resolved
//! with [`ServerOrigin::path_of`] and, for members, checked with
//! [`member_of`] before use.

use std::collections::{HashMap, HashSet};

use reqwest::{Method, StatusCode};

use super::{
    Addressed, CalDavAuth, CalDavError, CalDavHttp, DavRequest, EntityTag, MAX_DISCOVERY_BYTES,
    MAX_MULTIGET_BYTES, MAX_MULTISTATUS_BYTES, MAX_OBJECT_BYTES, Precondition, ServerOrigin,
    member_of,
};
use calendar_events_core::caldav::{Member, SyncPage, ical};
use calendar_events_core::models::OccurrenceRange;
use crate::caldav::xml::{self, MultiStatus};

#[cfg(test)]
mod test;

/// Most hrefs one `calendar-multiget` names.
pub const MULTIGET_BATCH: usize = 50;
/// Most `sync-collection` truncation pages followed for one listing.
const MAX_SYNC_PAGES: usize = 50;
/// Longest file name Macro gives a resource it creates.
const MAX_NAME_LENGTH: usize = 200;
const XML_BODY: &str = "application/xml; charset=utf-8";
const ICALENDAR_BODY: &str = "text/calendar; charset=utf-8";

/// One requested calendar object resource.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Fetched {
    /// The resource as stored.
    Found(FetchedResource),
    /// The server answered that the resource does not exist (its path).
    Missing(String),
}

/// A calendar object resource as the server stores it.
#[derive(Clone, PartialEq, Eq)]
pub struct FetchedResource {
    /// Validated path, directly under its collection.
    pub href: String,
    /// The ETag read with it, when strong.
    pub etag: Option<EntityTag>,
    /// The iCalendar bytes.
    pub body: Vec<u8>,
}

impl std::fmt::Debug for FetchedResource {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("FetchedResource")
            .field("bytes", &self.body.len())
            .field("strong_etag", &self.etag.is_some())
            .finish_non_exhaustive()
    }
}

/// What a successful PUT answered.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PutOutcome {
    /// The new version's ETag, when the server sent a strong one. Without
    /// it the stored copy must be read back.
    pub etag: Option<EntityTag>,
    /// `Location`, as a validated path under the same collection.
    pub location: Option<String>,
    /// RFC 6638 `Schedule-Tag`.
    pub schedule_tag: Option<String>,
}

/// A resource Macro may overwrite or delete: built only from a resource it
/// read itself whose every VEVENT carries the expected UID (plan §6.5). No
/// API overwrites or deletes by a listing or query result, so a server that
/// ignores a filter can never make Macro touch another event.
#[derive(Clone, PartialEq, Eq)]
pub struct ResourceRef {
    href: String,
    collection: String,
    etag: Option<EntityTag>,
    uid: String,
}

impl std::fmt::Debug for ResourceRef {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("ResourceRef")
            .field("strong_etag", &self.etag.is_some())
            .finish_non_exhaustive()
    }
}

impl ResourceRef {
    /// The reference to `fetched` when it lies directly under `collection`
    /// (a validated path) and every VEVENT's UID equals `expected_uid`,
    /// compared here rather than trusted from a server filter.
    pub fn matched(
        fetched: &FetchedResource,
        collection: &str,
        expected_uid: &str,
    ) -> Option<Self> {
        member_of(collection, &fetched.href).ok()?;
        if expected_uid.is_empty() {
            return None;
        }

        let root = ical::parse(&fetched.body).ok()?;
        let mut events = root.children("VEVENT").peekable();
        events.peek()?;
        let all_match = events.all(|event| {
            event
                .value("UID")
                .is_some_and(|uid| uid.trim() == expected_uid)
        });
        if !all_match {
            return None;
        }

        Some(Self {
            href: fetched.href.clone(),
            collection: collection.to_owned(),
            etag: fetched.etag.clone(),
            uid: expected_uid.to_owned(),
        })
    }

    /// The resource's path.
    pub fn href(&self) -> &str {
        &self.href
    }

    /// The strong ETag it was read with, if any.
    pub fn etag(&self) -> Option<&EntityTag> {
        self.etag.as_ref()
    }

    /// The UID every VEVENT of it carried.
    pub fn uid(&self) -> &str {
        &self.uid
    }
}

/// One entry of a `sync-collection` listing.
enum Listed {
    Changed(Option<String>),
    Removed,
}

impl CalDavHttp {
    /// `PROPFIND` the collection (well-known address, principal, home or
    /// calendar) at `path` with `body`. `limit` is [`MAX_DISCOVERY_BYTES`]
    /// for discovery and [`MAX_MULTISTATUS_BYTES`] for listings.
    pub async fn propfind(
        &self,
        server: &ServerOrigin,
        auth: &CalDavAuth,
        path: &str,
        depth: &'static str,
        body: Vec<u8>,
        limit: usize,
    ) -> Result<MultiStatus, CalDavError> {
        let request = DavRequest {
            method: dav_method("PROPFIND")?,
            path,
            addressed: Addressed::Collection,
            depth: Some(depth),
            body: Some((XML_BODY, body)),
            precondition: Precondition::None,
            success: &[StatusCode::MULTI_STATUS],
            limit,
        };
        let reply = self.send(server, auth, request).await?;
        xml::parse_multistatus(&reply.body)
    }

    /// The `DAV` compliance classes `path` advertises, lower-cased.
    pub async fn options(
        &self,
        server: &ServerOrigin,
        auth: &CalDavAuth,
        path: &str,
    ) -> Result<Vec<String>, CalDavError> {
        let request = DavRequest {
            method: Method::OPTIONS,
            path,
            addressed: Addressed::Collection,
            depth: None,
            body: None,
            precondition: Precondition::None,
            success: &[StatusCode::OK, StatusCode::NO_CONTENT],
            limit: MAX_DISCOVERY_BYTES,
        };
        let reply = self.send(server, auth, request).await?;
        Ok(reply
            .dav
            .as_deref()
            .unwrap_or_default()
            .split(',')
            .map(|token| token.trim().to_ascii_lowercase())
            .filter(|token| !token.is_empty())
            .collect())
    }

    /// RFC 6578 changes of `collection` since `token` (`None` lists every
    /// member), following truncation (507) pages until the listing is
    /// complete. An incomplete listing is an error, never a short one.
    pub async fn sync_collection(
        &self,
        server: &ServerOrigin,
        auth: &CalDavAuth,
        collection: &str,
        token: Option<&str>,
    ) -> Result<SyncPage, CalDavError> {
        let collection = collection_path(server, collection)?;
        let mut token = token.map(str::to_owned);
        let mut entries: Vec<(String, Listed)> = Vec::new();

        for _ in 0..MAX_SYNC_PAGES {
            let request = DavRequest {
                method: dav_method("REPORT")?,
                path: &collection,
                addressed: Addressed::Collection,
                depth: Some("0"),
                body: Some((XML_BODY, xml::sync_collection(token.as_deref()))),
                precondition: Precondition::None,
                success: &[StatusCode::MULTI_STATUS],
                limit: MAX_MULTISTATUS_BYTES,
            };
            let reply = self.send(server, auth, request).await?;
            let listing = xml::parse_multistatus(&reply.body)?;
            let truncated = listing.truncated(server, &collection);

            for response in &listing.responses {
                // The collection's own entry (and anything not directly
                // under it) is not a member.
                let Ok(path) = member_path(server, &collection, &response.href) else {
                    continue;
                };
                match response.status {
                    Some(404 | 410) => entries.push((path, Listed::Removed)),
                    Some(status) if !(200..300).contains(&status) => {}
                    _ => entries.push((path, Listed::Changed(response.props.etag.clone()))),
                }
            }

            let next = listing.sync_token.ok_or(CalDavError::Unsupported)?;
            if !truncated {
                return Ok(sync_page(entries, next));
            }
            // A truncated page must move the token forward to continue.
            if token.as_deref() == Some(next.as_str()) {
                return Err(CalDavError::Unsupported);
            }
            token = Some(next);
        }
        Err(CalDavError::Unsupported)
    }

    /// RFC 4791 `calendar-query`: members of `collection` with a VEVENT
    /// instance in `range`, with ETags only.
    pub async fn query_window(
        &self,
        server: &ServerOrigin,
        auth: &CalDavAuth,
        collection: &str,
        range: &OccurrenceRange,
    ) -> Result<Vec<Member>, CalDavError> {
        let collection = collection_path(server, collection)?;
        let request = DavRequest {
            method: dav_method("REPORT")?,
            path: &collection,
            addressed: Addressed::Collection,
            depth: Some("1"),
            body: Some((XML_BODY, xml::calendar_query(range))),
            precondition: Precondition::None,
            success: &[StatusCode::MULTI_STATUS],
            limit: MAX_MULTISTATUS_BYTES,
        };
        let reply = self.send(server, auth, request).await?;
        let listing = xml::parse_multistatus(&reply.body)?;
        if listing.truncated(server, &collection) {
            return Err(CalDavError::Unsupported);
        }

        let mut seen = HashSet::new();
        let mut members = Vec::new();
        for response in listing.responses {
            if response
                .status
                .is_some_and(|status| !(200..300).contains(&status))
            {
                continue;
            }
            let Ok(href) = member_path(server, &collection, &response.href) else {
                continue;
            };
            if seen.insert(href.clone()) {
                members.push(Member {
                    href,
                    etag: response.props.etag,
                });
            }
        }
        Ok(members)
    }

    /// RFC 4791 `calendar-multiget` of `hrefs` under `collection`, one
    /// result per href in order. Batches hold at most [`MULTIGET_BATCH`]
    /// hrefs; an oversized answer splits its batch in half. A member the
    /// server answers 404 for is [`Fetched::Missing`]; one it leaves out is
    /// read on its own, never assumed gone.
    pub async fn multiget(
        &self,
        server: &ServerOrigin,
        auth: &CalDavAuth,
        collection: &str,
        hrefs: &[String],
    ) -> Result<Vec<Fetched>, CalDavError> {
        let collection = collection_path(server, collection)?;
        let paths = hrefs
            .iter()
            .map(|href| member_path(server, &collection, href))
            .collect::<Result<Vec<_>, _>>()?;

        // Batches still to send, the next on top.
        let mut found: HashMap<String, Fetched> = HashMap::new();
        let mut batches: Vec<&[String]> = paths.chunks(MULTIGET_BATCH).rev().collect();
        while let Some(batch) = batches.pop() {
            match self.multiget_batch(server, auth, &collection, batch).await {
                Ok(fetched) => found.extend(fetched),
                Err(CalDavError::Unsupported) if batch.len() > 1 => {
                    let (first, second) = batch.split_at(batch.len() / 2);
                    batches.push(second);
                    batches.push(first);
                }
                Err(error) => return Err(error),
            }
        }

        let mut results = Vec::with_capacity(paths.len());
        for path in &paths {
            let fetched = match found.remove(path) {
                Some(fetched) => fetched,
                None => self.get(server, auth, &collection, path).await?,
            };
            results.push(fetched);
        }
        Ok(results)
    }

    async fn multiget_batch(
        &self,
        server: &ServerOrigin,
        auth: &CalDavAuth,
        collection: &str,
        batch: &[String],
    ) -> Result<Vec<(String, Fetched)>, CalDavError> {
        let request = DavRequest {
            method: dav_method("REPORT")?,
            path: collection,
            addressed: Addressed::Collection,
            depth: None,
            body: Some((XML_BODY, xml::calendar_multiget(batch))),
            precondition: Precondition::None,
            success: &[StatusCode::MULTI_STATUS],
            limit: MAX_MULTIGET_BYTES,
        };
        let reply = self.send(server, auth, request).await?;
        let listing = xml::parse_multistatus(&reply.body)?;

        let mut fetched = Vec::new();
        for response in listing.responses {
            let Ok(path) = member_path(server, collection, &response.href) else {
                continue;
            };
            if !batch.contains(&path) {
                continue;
            }
            if matches!(response.status, Some(404 | 410)) {
                fetched.push((path.clone(), Fetched::Missing(path)));
                continue;
            }
            if let Some(data) = response.props.calendar_data {
                let etag = response.props.etag.as_deref().and_then(EntityTag::strong);
                let resource = FetchedResource {
                    href: path.clone(),
                    etag,
                    body: data.into_bytes(),
                };
                fetched.push((path, Fetched::Found(resource)));
            }
        }
        Ok(fetched)
    }

    /// `GET` one member of `collection`; 404 is [`Fetched::Missing`].
    pub async fn get(
        &self,
        server: &ServerOrigin,
        auth: &CalDavAuth,
        collection: &str,
        href: &str,
    ) -> Result<Fetched, CalDavError> {
        let collection = collection_path(server, collection)?;
        let path = member_path(server, &collection, href)?;
        let request = DavRequest {
            method: Method::GET,
            path: &path,
            addressed: Addressed::Member,
            depth: None,
            body: None,
            precondition: Precondition::None,
            success: &[StatusCode::OK],
            limit: MAX_OBJECT_BYTES,
        };
        match self.send(server, auth, request).await {
            Ok(reply) => Ok(Fetched::Found(FetchedResource {
                etag: reply.etag.as_deref().and_then(EntityTag::strong),
                body: reply.body,
                href: path,
            })),
            Err(CalDavError::Missing) => Ok(Fetched::Missing(path)),
            Err(error) => Err(error),
        }
    }

    /// Create `collection` + `name` with `If-None-Match: *`; an existing
    /// resource is [`CalDavError::Conflict`]. `name` is a bare file name
    /// such as `macro-<key>.ics`.
    pub async fn put_new(
        &self,
        server: &ServerOrigin,
        auth: &CalDavAuth,
        collection: &str,
        name: &str,
        ical: &[u8],
    ) -> Result<PutOutcome, CalDavError> {
        let collection = collection_path(server, collection)?;
        check_name(name)?;
        let path = member_path(server, &collection, &format!("{collection}{name}"))?;
        self.put(server, auth, &collection, &path, Precondition::Absent, ical)
            .await
    }

    /// Replace exactly the version `resource` was read at (`If-Match`). A
    /// reference without a strong ETag is refused: Macro never overwrites
    /// unconditionally.
    pub async fn put_if_match(
        &self,
        server: &ServerOrigin,
        auth: &CalDavAuth,
        resource: &ResourceRef,
        ical: &[u8],
    ) -> Result<PutOutcome, CalDavError> {
        let etag = resource.etag.as_ref().ok_or(CalDavError::Unsupported)?;
        let precondition = Precondition::Matches(etag);
        self.put(
            server,
            auth,
            &resource.collection,
            &resource.href,
            precondition,
            ical,
        )
        .await
    }

    /// Delete exactly the version `resource` was read at (`If-Match`); a
    /// resource already gone is success. Refused without a strong ETag.
    pub async fn delete_if_match(
        &self,
        server: &ServerOrigin,
        auth: &CalDavAuth,
        resource: &ResourceRef,
    ) -> Result<(), CalDavError> {
        let etag = resource.etag.as_ref().ok_or(CalDavError::Unsupported)?;
        member_of(&resource.collection, &resource.href)?;
        let request = DavRequest {
            method: Method::DELETE,
            path: &resource.href,
            addressed: Addressed::Member,
            depth: None,
            body: None,
            precondition: Precondition::Matches(etag),
            success: &[StatusCode::OK, StatusCode::ACCEPTED, StatusCode::NO_CONTENT],
            limit: MAX_OBJECT_BYTES,
        };
        match self.send(server, auth, request).await {
            Ok(_) | Err(CalDavError::Missing) => Ok(()),
            Err(error) => Err(error),
        }
    }

    async fn put(
        &self,
        server: &ServerOrigin,
        auth: &CalDavAuth,
        collection: &str,
        path: &str,
        precondition: Precondition<'_>,
        ical: &[u8],
    ) -> Result<PutOutcome, CalDavError> {
        if ical.is_empty() || ical.len() > MAX_OBJECT_BYTES {
            return Err(CalDavError::Unsupported);
        }
        member_of(collection, path)?;
        let request = DavRequest {
            method: Method::PUT,
            path,
            addressed: Addressed::Member,
            depth: None,
            body: Some((ICALENDAR_BODY, ical.to_vec())),
            precondition,
            success: &[StatusCode::CREATED, StatusCode::NO_CONTENT, StatusCode::OK],
            // A server may echo the object; the write has happened either way.
            limit: MAX_OBJECT_BYTES,
        };
        let reply = self.send(server, auth, request).await?;
        let location = reply
            .location
            .as_deref()
            .and_then(|location| member_path(server, collection, location).ok());
        Ok(PutOutcome {
            etag: reply.etag.as_deref().and_then(EntityTag::strong),
            location,
            schedule_tag: reply.schedule_tag,
        })
    }
}

fn dav_method(name: &str) -> Result<Method, CalDavError> {
    Method::from_bytes(name.as_bytes()).map_err(|_| CalDavError::Transient)
}

/// A collection on `server` (href or path) as a validated path ending in `/`.
pub fn collection_path(server: &ServerOrigin, collection: &str) -> Result<String, CalDavError> {
    let path = server.path_of(collection)?;
    if !path.ends_with('/') {
        return Err(CalDavError::Address);
    }
    Ok(path)
}

/// A member href as a validated path directly under `collection`.
fn member_path(server: &ServerOrigin, collection: &str, href: &str) -> Result<String, CalDavError> {
    let path = server.path_of(href)?;
    member_of(collection, &path)?;
    Ok(path)
}

/// A file name Macro creates: ASCII letters, digits, `-`, `_` and `.`, not
/// starting with a dot, ending in `.ics`.
fn check_name(name: &str) -> Result<(), CalDavError> {
    let allowed = name
        .bytes()
        .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.'));
    let valid = allowed
        && name.len() <= MAX_NAME_LENGTH
        && name.len() > ".ics".len()
        && !name.starts_with('.')
        && name.ends_with(".ics");
    if !valid {
        return Err(CalDavError::Address);
    }
    Ok(())
}

/// Each href's latest state across truncation pages, in listing order.
fn sync_page(entries: Vec<(String, Listed)>, token: String) -> SyncPage {
    let mut seen = HashSet::new();
    let latest: Vec<(String, Listed)> = entries
        .into_iter()
        .rev()
        .filter(|(href, _)| seen.insert(href.clone()))
        .collect();

    let mut page = SyncPage {
        token: Some(token),
        ..SyncPage::default()
    };
    for (href, listed) in latest.into_iter().rev() {
        match listed {
            Listed::Changed(etag) => page.members.push(Member { href, etag }),
            Listed::Removed => page.removed.push(href),
        }
    }
    page
}
