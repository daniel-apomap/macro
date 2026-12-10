//! Macro's calendar writes on CalDAV collections (plan §6.4, §8.5, §9).
//!
//! Every replace or delete goes through a [`ResourceRef`] built from a read
//! of our own whose UID matched the one Macro stored for that href; nothing
//! deletes or overwrites by a server's query result. After a write the
//! resource is read back and normalized from the provider's stored copy,
//! never from what was sent. In client scheduling mode the iTIP messages the
//! change implies are queued for the mail service.

use chrono::Utc;
use uuid::Uuid;

use super::http::{
    CalDavAuth, CalDavError, CalDavHttp, Fetched, FetchedResource, ResourceRef, ServerOrigin,
};
use super::reader::provider_error;
use calendar_events_core::caldav::ical::{self, Component};
use calendar_events_core::caldav::normalize::{Normalized, normalize_bytes};
use calendar_events_core::caldav::write::{
    self, Organizer, PatchScope, TruncateEffect, WriteContext, WriteRefusal,
};
use calendar_events_core::caldav::{
    CalDavItipOutbox, CalDavItipTarget, CalDavWriteFacts, CalDavWriteFactsReader, OutboxMessage,
    SchedulingMode, itip,
};
use calendar_events_core::ics::EventSnapshot;
use calendar_events_core::models::{
    ActorInboxes, AttendeeResponseStatus, CalendarAttendeeInput, CalendarEventDraft,
    CalendarEventPatch, CalendarEventUpsert, ProviderCalendarTarget,
};
use calendar_events_core::ports::{
    CalendarMutationProvider, CalendarProviderError, CalendarProviderErrorKind, CalendarRsvpScope,
    CalendarUpdateScope, ProviderImportOutcome, ProviderInstanceUpdateOutcome,
    ProviderInviteOutcome, ProviderRsvpOutcome, ProviderSeriesMutationOutcome,
};

#[cfg(test)]
mod test;

/// A write the provider refused because the resource changed meanwhile.
const CHANGED_AT_PROVIDER: &str = "The event changed in the calendar; reload it and try again";

/// The CalDAV mutation adapter.
pub struct CalDavClient<F, O> {
    http: CalDavHttp,
    facts: F,
    outbox: O,
    uid_domain: String,
}

/// One account's write session: its server, credentials and facts.
struct Session<'a> {
    server: ServerOrigin,
    auth: CalDavAuth,
    facts: CalDavWriteFacts,
    target: &'a ProviderCalendarTarget,
}

impl Session<'_> {
    fn collection(&self) -> &str {
        &self.target.provider_calendar_id
    }

    fn context(&self) -> WriteContext {
        WriteContext {
            mode: self.facts.scheduling_mode,
            normalize: self.facts.context.clone(),
            now: Utc::now(),
        }
    }
}

/// A resource read for an edit: its matched ref, its tree and its bytes.
struct Read {
    resource: ResourceRef,
    tree: Component,
}

impl<F: CalDavWriteFactsReader, O: CalDavItipOutbox> CalDavClient<F, O> {
    /// Compose the adapter. `uid_domain` is the domain part of UIDs Macro
    /// mints (`CALDAV_UID_DOMAIN`).
    pub fn new(http: CalDavHttp, facts: F, outbox: O, uid_domain: String) -> Self {
        Self {
            http,
            facts,
            outbox,
            uid_domain,
        }
    }

    async fn session<'a>(
        &self,
        access_token: &str,
        target: &'a ProviderCalendarTarget,
    ) -> Result<Session<'a>, CalendarProviderError> {
        let facts = self
            .facts
            .caldav_write_facts(target.email_link_id, target.calendar_id)
            .await
            .map_err(|_| transient("CalDAV account facts unavailable"))?
            .ok_or_else(|| {
                CalendarProviderError::new(
                    CalendarProviderErrorKind::ReauthRequired,
                    "CalDAV account not configured",
                )
            })?;
        let server = self
            .http
            .origins()
            .server_of(&facts.server_origin)
            .map_err(provider_error)?;
        let auth = CalDavAuth::from_header(access_token).map_err(provider_error)?;
        Ok(Session {
            server,
            auth,
            facts,
            target,
        })
    }

    /// Read `href` for an edit. The UID must equal the one stored for it.
    async fn read_for_edit(
        &self,
        session: &Session<'_>,
        href: &str,
    ) -> Result<Option<Read>, CalendarProviderError> {
        let stored = self
            .facts
            .caldav_member_by_href(session.target.calendar_id, href)
            .await
            .map_err(|_| transient("CalDAV member unavailable"))?;
        let Some(expected_uid) = stored.and_then(|member| member.ical_uid) else {
            return Err(CalendarProviderError::refused(
                "This event is still syncing; try again in a moment",
            ));
        };
        let fetched = match self
            .http
            .get(&session.server, &session.auth, session.collection(), href)
            .await
            .map_err(provider_error)?
        {
            Fetched::Found(fetched) => fetched,
            Fetched::Missing(_) => return Ok(None),
        };
        let resource = ResourceRef::matched(&fetched, session.collection(), &expected_uid)
            .ok_or_else(|| CalendarProviderError::refused(CHANGED_AT_PROVIDER))?;
        let tree = ical::parse(&fetched.body)
            .map_err(|_| CalendarProviderError::refused("The event cannot be edited"))?;
        Ok(Some(Read { resource, tree }))
    }

    /// Read `href` back after a write and normalize the stored copy.
    async fn echo(
        &self,
        session: &Session<'_>,
        href: &str,
    ) -> Result<Option<(CalendarEventUpsert, Component)>, CalendarProviderError> {
        let fetched = match self
            .http
            .get(&session.server, &session.auth, session.collection(), href)
            .await
            .map_err(provider_error)?
        {
            Fetched::Found(fetched) => fetched,
            Fetched::Missing(_) => return Ok(None),
        };
        self.normalized(session, &fetched).map(Some)
    }

    fn normalized(
        &self,
        session: &Session<'_>,
        fetched: &FetchedResource,
    ) -> Result<(CalendarEventUpsert, Component), CalendarProviderError> {
        let tree = ical::parse(&fetched.body)
            .map_err(|_| CalendarProviderError::refused("The event cannot be read"))?;
        log_schedule_status(&tree);
        let etag = fetched.etag.as_ref().map(|tag| tag.as_str().to_string());
        match normalize_bytes(
            &fetched.body,
            &fetched.href,
            etag.as_deref(),
            &session.facts.context,
            session.target,
        ) {
            Ok(Normalized::Event(resource)) => Ok((resource.upsert, tree)),
            Ok(Normalized::NotAnEvent) | Err(_) => {
                Err(CalendarProviderError::refused("The event cannot be read"))
            }
        }
    }

    /// Replace a resource with `tree`; on a conflict, re-read and apply
    /// `edit` once more, then give up.
    async fn replace<E>(
        &self,
        session: &Session<'_>,
        href: &str,
        mut read: Read,
        edit: E,
    ) -> Result<Option<(CalendarEventUpsert, Component, Component)>, CalendarProviderError>
    where
        E: Fn(&mut Component, &WriteContext) -> Result<(), WriteRefusal>,
    {
        for attempt in 0..2 {
            let before = read.tree.clone();
            let mut after = read.tree;
            edit(&mut after, &session.context()).map_err(refusal)?;
            let body = ical::serialize(&after);
            match self
                .http
                .put_if_match(
                    &session.server,
                    &session.auth,
                    &read.resource,
                    body.as_bytes(),
                )
                .await
            {
                Ok(_) => {
                    let Some((upsert, stored)) = self.echo(session, href).await? else {
                        return Ok(None);
                    };
                    self.queue_itip(session, Some(&before), Some(&stored))
                        .await?;
                    return Ok(Some((upsert, before, stored)));
                }
                Err(CalDavError::Conflict) if attempt == 0 => {
                    let Some(again) = self.read_for_edit(session, href).await? else {
                        return Ok(None);
                    };
                    read = again;
                }
                Err(CalDavError::Conflict) => {
                    return Err(CalendarProviderError::refused(CHANGED_AT_PROVIDER));
                }
                Err(error) => return Err(provider_error(error)),
            }
        }
        Err(CalendarProviderError::refused(CHANGED_AT_PROVIDER))
    }

    /// Queue the iTIP messages a change implies, in client mode only.
    async fn queue_itip(
        &self,
        session: &Session<'_>,
        before: Option<&Component>,
        after: Option<&Component>,
    ) -> Result<(), CalendarProviderError> {
        if session.facts.scheduling_mode != SchedulingMode::Client {
            return Ok(());
        }
        let messages: Vec<OutboxMessage> = itip::messages(before, after, &session.facts.context)
            .into_iter()
            .map(|message| OutboxMessage {
                id: Uuid::now_v7(),
                link_id: session.target.email_link_id,
                user_id: session.facts.user_id.clone(),
                ical_uid: message.ical_uid,
                method: message.method.into(),
                recipients: message.recipients.into_iter().take(100).collect(),
                subject: message.subject,
                body_text: message.body_text,
                ics: message.ics,
            })
            .collect();
        if messages.is_empty() {
            return Ok(());
        }
        // The provider already holds the change; a lost queue write loses
        // only the mail, so it is logged rather than failing the change.
        if let Err(error) = self.outbox.enqueue_itip(messages).await {
            tracing::error!(error = ?error, "failed to queue CalDAV scheduling mail");
        }
        Ok(())
    }

    /// Find where the provider stored a resource it accepted under `href`,
    /// by UID compared client-side: the PUT href or `Location` first, then
    /// what a sync listing shows as new since `before_token`.
    async fn locate(
        &self,
        session: &Session<'_>,
        href: &str,
        location: Option<&str>,
        uid: &str,
        before_token: Option<&str>,
    ) -> Result<Option<FetchedResource>, CalendarProviderError> {
        let mut candidates: Vec<String> = location.into_iter().map(str::to_string).collect();
        candidates.push(href.to_string());
        if !session.facts.features.stable_put_href && session.facts.features.sync_collection {
            let page = self
                .http
                .sync_collection(
                    &session.server,
                    &session.auth,
                    session.collection(),
                    before_token,
                )
                .await
                .map_err(provider_error)?;
            candidates.extend(page.members.into_iter().map(|member| member.href));
        }
        let mut seen = std::collections::HashSet::new();
        for candidate in candidates {
            if !seen.insert(candidate.clone()) {
                continue;
            }
            let fetched = match self
                .http
                .get(
                    &session.server,
                    &session.auth,
                    session.collection(),
                    &candidate,
                )
                .await
            {
                Ok(Fetched::Found(fetched)) => fetched,
                Ok(Fetched::Missing(_)) | Err(CalDavError::Address) => continue,
                Err(error) => return Err(provider_error(error)),
            };
            if ResourceRef::matched(&fetched, session.collection(), uid).is_some() {
                return Ok(Some(fetched));
            }
        }
        Ok(None)
    }

    /// Create `tree` as `name`; a retry after a lost answer finds the copy
    /// the first attempt created.
    async fn create(
        &self,
        session: &Session<'_>,
        name: &str,
        uid: &str,
        tree: &Component,
    ) -> Result<CalendarEventUpsert, CalendarProviderError> {
        let href = format!("{}{name}", session.collection());
        // Without stable hrefs the stored copy is found among what a sync
        // listing shows as new, so take the token before writing.
        let before_token =
            if !session.facts.features.stable_put_href && session.facts.features.sync_collection {
                self.http
                    .sync_collection(&session.server, &session.auth, session.collection(), None)
                    .await
                    .map_err(provider_error)?
                    .token
            } else {
                None
            };
        let body = ical::serialize(tree);
        let location = match self
            .http
            .put_new(
                &session.server,
                &session.auth,
                session.collection(),
                name,
                body.as_bytes(),
            )
            .await
        {
            Ok(outcome) => outcome.location,
            // Already created by an earlier attempt: find it below.
            Err(CalDavError::Conflict) => None,
            Err(error) => return Err(provider_error(error)),
        };
        let Some(fetched) = self
            .locate(
                session,
                &href,
                location.as_deref(),
                uid,
                before_token.as_deref(),
            )
            .await?
        else {
            return Err(transient(
                "The event was saved and will appear after the next sync",
            ));
        };
        let (upsert, stored) = self.normalized(session, &fetched)?;
        self.queue_itip(session, None, Some(&stored)).await?;
        Ok(upsert)
    }
}

impl<F: CalDavWriteFactsReader, O: CalDavItipOutbox> CalDavClient<F, O> {
    /// Apply a scheduling message received by mail (plan §9.4) for a
    /// client-scheduled account; in server mode the provider applied it.
    /// Returns a fixed label of what happened.
    pub async fn receive_itip(
        &self,
        access_token: &str,
        place: &CalDavItipTarget,
        message: &Component,
        sender: Option<&str>,
    ) -> Result<&'static str, CalendarProviderError> {
        let session = self.session(access_token, &place.target).await?;
        if session.facts.scheduling_mode == SchedulingMode::Server {
            return Ok("applied by the provider");
        }
        let stored = match &place.member {
            Some(member) => self.read_for_edit(&session, &member.href).await?,
            None => None,
        };
        let ctx = session.context();
        match itip::apply_inbound(
            message,
            stored.as_ref().map(|read| &read.tree),
            sender,
            &ctx,
            ctx.now,
        ) {
            itip::InboundOutcome::Ignore(reason) => Ok(reason),
            itip::InboundOutcome::Update(tree) => {
                let Some(read) = stored else {
                    return Ok("event gone");
                };
                let body = ical::serialize(&tree);
                match self
                    .http
                    .put_if_match(
                        &session.server,
                        &session.auth,
                        &read.resource,
                        body.as_bytes(),
                    )
                    .await
                {
                    Ok(_) => Ok("applied"),
                    // Redelivery retries against the newer copy.
                    Err(CalDavError::Conflict) => {
                        Err(transient("The event changed; the message will be retried"))
                    }
                    Err(error) => Err(provider_error(error)),
                }
            }
            itip::InboundOutcome::NewInvitation(mut tree) => {
                // Plan §18: only a current teammate's invitation is added,
                // as tentative; others wait in the inbox.
                let organizer = tree
                    .children("VEVENT")
                    .find_map(|event| event.value("ORGANIZER"))
                    .and_then(calendar_events_core::caldav::normalize::address);
                let Some(organizer) = organizer else {
                    return Ok("invitation without organizer");
                };
                let teammate = self
                    .facts
                    .caldav_is_teammate(&session.facts.user_id, &organizer)
                    .await
                    .map_err(|_| transient("CalDAV team lookup unavailable"))?;
                if !teammate {
                    return Ok("not from a teammate");
                }
                if write::set_partstat(
                    &mut tree,
                    &PatchScope::Series,
                    AttendeeResponseStatus::Tentative,
                    &ctx,
                )
                .is_err()
                {
                    return Ok("not invited");
                }
                let Some(uid) = tree
                    .children("VEVENT")
                    .find_map(|event| event.value("UID"))
                    .map(|uid| uid.trim().to_string())
                else {
                    return Ok("invitation without UID");
                };
                let name = format!(
                    "macro-{}.ics",
                    Uuid::new_v5(&Uuid::NAMESPACE_OID, uid.as_bytes())
                );
                self.create(&session, &name, &uid, &tree).await?;
                Ok("added as tentative")
            }
        }
    }
}

impl<F: CalDavWriteFactsReader, O: CalDavItipOutbox> CalendarMutationProvider
    for CalDavClient<F, O>
{
    async fn delete_created_event(
        &self,
        access_token: &str,
        target: &ProviderCalendarTarget,
        creation_key: Uuid,
    ) -> Result<Vec<String>, CalendarProviderError> {
        let session = self.session(access_token, target).await?;
        let uid = format!("macro-{creation_key}@{}", self.uid_domain);
        let Some(member) = self
            .facts
            .caldav_member_by_uid(target.calendar_id, &uid)
            .await
            .map_err(|_| transient("CalDAV member unavailable"))?
        else {
            return Ok(Vec::new());
        };
        let Some(read) = self.read_for_edit(&session, &member.href).await? else {
            return Ok(vec![member.href]);
        };
        self.http
            .delete_if_match(&session.server, &session.auth, &read.resource)
            .await
            .map_err(provider_error)?;
        self.queue_itip(&session, Some(&read.tree), None).await?;
        Ok(vec![member.href])
    }

    async fn create_event(
        &self,
        access_token: &str,
        target: &ProviderCalendarTarget,
        draft: &CalendarEventDraft,
    ) -> Result<CalendarEventUpsert, CalendarProviderError> {
        let session = self.session(access_token, target).await?;
        let key = draft.idempotency_key.unwrap_or_else(Uuid::now_v7);
        let uid = format!("macro-{key}@{}", self.uid_domain);
        let organizer = Organizer {
            email: session.facts.context.link_email.clone(),
            name: session.facts.display_name.clone(),
        };
        let tree =
            write::new_resource(draft, &uid, &organizer, &session.context()).map_err(refusal)?;
        self.create(&session, &format!("macro-{key}.ics"), &uid, &tree)
            .await
    }

    async fn update_event(
        &self,
        access_token: &str,
        target: &ProviderCalendarTarget,
        provider_event_id: &str,
        patch: &CalendarEventPatch,
    ) -> Result<Option<CalendarEventUpsert>, CalendarProviderError> {
        let session = self.session(access_token, target).await?;
        let Some(read) = self.read_for_edit(&session, provider_event_id).await? else {
            return Ok(None);
        };
        let edit = |tree: &mut Component, ctx: &WriteContext| {
            write::apply_patch(tree, &PatchScope::Series, patch, ctx).map(|_| ())
        };
        Ok(self
            .replace(&session, provider_event_id, read, edit)
            .await?
            .map(|(upsert, _, _)| upsert))
    }

    async fn update_event_instance(
        &self,
        access_token: &str,
        target: &ProviderCalendarTarget,
        master_provider_event_id: &str,
        original_start: &str,
        patch: &CalendarEventPatch,
    ) -> Result<ProviderInstanceUpdateOutcome, CalendarProviderError> {
        let session = self.session(access_token, target).await?;
        let Some(read) = self
            .read_for_edit(&session, master_provider_event_id)
            .await?
        else {
            return Ok(ProviderInstanceUpdateOutcome::SeriesGone);
        };
        let scope = PatchScope::Instance {
            original_start: original_start.to_string(),
        };
        let edit = |tree: &mut Component, ctx: &WriteContext| {
            write::apply_patch(tree, &scope, patch, ctx).map(|_| ())
        };
        match self
            .replace(&session, master_provider_event_id, read, edit)
            .await?
        {
            Some((upsert, _, _)) => Ok(ProviderInstanceUpdateOutcome::Applied(Box::new(upsert))),
            None => Ok(ProviderInstanceUpdateOutcome::SeriesGone),
        }
    }

    async fn refresh_event(
        &self,
        access_token: &str,
        target: &ProviderCalendarTarget,
        master_provider_event_id: &str,
    ) -> Result<Option<CalendarEventUpsert>, CalendarProviderError> {
        let session = self.session(access_token, target).await?;
        Ok(self
            .echo(&session, master_provider_event_id)
            .await?
            .map(|(upsert, _)| upsert))
    }

    async fn delete_event(
        &self,
        access_token: &str,
        target: &ProviderCalendarTarget,
        provider_event_id: &str,
    ) -> Result<(), CalendarProviderError> {
        let session = self.session(access_token, target).await?;
        let Some(read) = self.read_for_edit(&session, provider_event_id).await? else {
            return Ok(());
        };
        match self
            .http
            .delete_if_match(&session.server, &session.auth, &read.resource)
            .await
        {
            Ok(()) => {}
            Err(CalDavError::Conflict) => {
                return Err(CalendarProviderError::refused(CHANGED_AT_PROVIDER));
            }
            Err(error) => return Err(provider_error(error)),
        }
        self.queue_itip(&session, Some(&read.tree), None).await
    }

    async fn delete_event_instance(
        &self,
        access_token: &str,
        target: &ProviderCalendarTarget,
        master_provider_event_id: &str,
        original_start: &str,
    ) -> Result<ProviderSeriesMutationOutcome, CalendarProviderError> {
        let session = self.session(access_token, target).await?;
        let Some(read) = self
            .read_for_edit(&session, master_provider_event_id)
            .await?
        else {
            return Ok(ProviderSeriesMutationOutcome::Gone);
        };
        let edit = |tree: &mut Component, ctx: &WriteContext| {
            write::exclude_instance(tree, original_start, ctx)
        };
        match self
            .replace(&session, master_provider_event_id, read, edit)
            .await?
        {
            Some((upsert, _, _)) => Ok(ProviderSeriesMutationOutcome::Applied(Box::new(upsert))),
            None => Ok(ProviderSeriesMutationOutcome::Gone),
        }
    }

    async fn truncate_recurring_event(
        &self,
        access_token: &str,
        target: &ProviderCalendarTarget,
        master_provider_event_id: &str,
        original_start: &str,
    ) -> Result<ProviderSeriesMutationOutcome, CalendarProviderError> {
        let session = self.session(access_token, target).await?;
        let Some(read) = self
            .read_for_edit(&session, master_provider_event_id)
            .await?
        else {
            return Ok(ProviderSeriesMutationOutcome::Gone);
        };
        let mut probe = read.tree.clone();
        let effect = write::truncate_before(&mut probe, original_start, &session.context())
            .map_err(refusal)?;
        if effect == TruncateEffect::NothingLeft {
            self.http
                .delete_if_match(&session.server, &session.auth, &read.resource)
                .await
                .map_err(provider_error)?;
            self.queue_itip(&session, Some(&read.tree), None).await?;
            return Ok(ProviderSeriesMutationOutcome::SeriesDeleted);
        }
        let edit = |tree: &mut Component, ctx: &WriteContext| {
            write::truncate_before(tree, original_start, ctx).map(|_| ())
        };
        match self
            .replace(&session, master_provider_event_id, read, edit)
            .await?
        {
            Some((upsert, _, _)) => Ok(ProviderSeriesMutationOutcome::Applied(Box::new(upsert))),
            None => Ok(ProviderSeriesMutationOutcome::Gone),
        }
    }

    async fn rsvp_event(
        &self,
        access_token: &str,
        target: &ProviderCalendarTarget,
        master_provider_event_id: &str,
        // CalDAV addresses occurrences by RECURRENCE-ID, never by stand-in.
        _stand_in_provider_event_id: Option<&str>,
        _actor: &ActorInboxes,
        response: AttendeeResponseStatus,
        scope: &CalendarRsvpScope,
    ) -> Result<ProviderRsvpOutcome, CalendarProviderError> {
        let session = self.session(access_token, target).await?;
        let Some(read) = self
            .read_for_edit(&session, master_provider_event_id)
            .await?
        else {
            return Ok(ProviderRsvpOutcome::Gone);
        };
        let scope = match scope {
            CalendarRsvpScope::All => PatchScope::Series,
            CalendarRsvpScope::ThisEvent { recurrence_id } => PatchScope::Instance {
                original_start: recurrence_id.clone(),
            },
        };
        let edit = |tree: &mut Component, ctx: &WriteContext| {
            write::set_partstat(tree, &scope, response, ctx)
        };
        match self
            .replace(&session, master_provider_event_id, read, edit)
            .await
        {
            Ok(Some((upsert, _, _))) => Ok(ProviderRsvpOutcome::Applied(Box::new(upsert))),
            Ok(None) => Ok(ProviderRsvpOutcome::Gone),
            Err(error) if error.message() == NOT_ATTENDEE => Ok(ProviderRsvpOutcome::NotAttendee),
            Err(error) => Err(error),
        }
    }

    async fn add_attendees(
        &self,
        access_token: &str,
        target: &ProviderCalendarTarget,
        master_provider_event_id: &str,
        _actor: &ActorInboxes,
        guests: &[CalendarAttendeeInput],
        scope: &CalendarUpdateScope,
    ) -> Result<ProviderInviteOutcome, CalendarProviderError> {
        let session = self.session(access_token, target).await?;
        let Some(read) = self
            .read_for_edit(&session, master_provider_event_id)
            .await?
        else {
            return Err(CalendarProviderError::refused("The event no longer exists"));
        };
        let scope = match scope {
            CalendarUpdateScope::All => PatchScope::Series,
            CalendarUpdateScope::ThisEvent { recurrence_id } => PatchScope::Instance {
                original_start: recurrence_id.clone(),
            },
        };
        let edit = |tree: &mut Component, ctx: &WriteContext| {
            write::add_attendees(tree, &scope, guests, ctx).map(|_| ())
        };
        match self
            .replace(&session, master_provider_event_id, read, edit)
            .await?
        {
            Some((upsert, _, _)) => Ok(ProviderInviteOutcome::Applied(Box::new(upsert))),
            None => Err(CalendarProviderError::refused("The event no longer exists")),
        }
    }

    async fn import_event(
        &self,
        access_token: &str,
        target: &ProviderCalendarTarget,
        source: &EventSnapshot,
    ) -> Result<ProviderImportOutcome, CalendarProviderError> {
        let session = self.session(access_token, target).await?;
        // The calendar's own members decide whether it holds the meeting;
        // a server's UID filter is never trusted.
        let held = self
            .facts
            .caldav_member_by_uid(target.calendar_id, &source.ical_uid)
            .await
            .map_err(|_| transient("CalDAV member unavailable"))?;
        if held.is_some() {
            return Ok(ProviderImportOutcome::AlreadyHeld);
        }
        let tree = match write::snapshot_resource(source, &session.context()) {
            Ok(tree) => tree,
            Err(refused) => return Ok(ProviderImportOutcome::Refused(refusal(refused))),
        };
        let name = format!(
            "macro-{}.ics",
            Uuid::new_v5(&Uuid::NAMESPACE_OID, source.ical_uid.as_bytes())
        );
        match self.create(&session, &name, &source.ical_uid, &tree).await {
            Ok(upsert) => Ok(ProviderImportOutcome::Imported(Box::new(upsert))),
            Err(error) if error.kind() == CalendarProviderErrorKind::Permanent => {
                Ok(ProviderImportOutcome::Refused(error))
            }
            Err(error) => Err(error),
        }
    }

    async fn stop_watch_channel(
        &self,
        _access_token: &str,
        _email_link_id: Uuid,
        _channel_id: &str,
        _resource_id: &str,
    ) -> Result<(), CalendarProviderError> {
        // CalDAV calendars are polled; there is no push channel.
        Ok(())
    }
}

/// The message a refused RSVP carries, matched to report `NotAttendee`.
const NOT_ATTENDEE: &str = "not an attendee";

fn refusal(refusal: WriteRefusal) -> CalendarProviderError {
    match refusal {
        WriteRefusal::ProviderRejected(message) => CalendarProviderError::refused(message),
        WriteRefusal::Unreadable(_) => CalendarProviderError::refused("The event cannot be edited"),
        WriteRefusal::NotAttendee => CalendarProviderError::refused(NOT_ATTENDEE),
    }
}

fn transient(message: &'static str) -> CalendarProviderError {
    CalendarProviderError::new(CalendarProviderErrorKind::Transient, message)
}

/// In server mode the provider delivers invitations; log the attendees it
/// reports it could not reach (`SCHEDULE-STATUS` 3.x or 5.x), counts only.
fn log_schedule_status(tree: &Component) {
    let failed = tree
        .children("VEVENT")
        .flat_map(|event| event.properties_named("ATTENDEE"))
        .filter(|attendee| {
            attendee
                .param("SCHEDULE-STATUS")
                .is_some_and(|status| status.starts_with("3.") || status.starts_with("5."))
        })
        .count();
    if failed > 0 {
        tracing::warn!(
            attendees = failed,
            "invitation_delivery_failed: the CalDAV server could not deliver invitations"
        );
    }
}
