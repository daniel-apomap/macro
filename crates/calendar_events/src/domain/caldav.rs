//! Self-hosted CalDAV calendars: the iCalendar codec, the durable sync and
//! the scheduling (iTIP) policy, behind ports the CalDAV and Postgres
//! adapters implement. Nothing here branches on a provider's name: provider
//! differences are detected capabilities ([`CalDavServerFeatures`]) and the
//! adapter's removable profile table.

use rootcause::Report;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use super::models::{
    CalendarEventUpsert, CalendarGrantBinding, CalendarLinkTokenIdentity, OccurrenceRange,
    ProviderCalendarTarget,
};
use super::ports::{CalendarProviderError, CalendarProviderErrorKind, CalendarRepository};
use super::sync_progress::{CalendarsChange, SkippedOccurrence, SyncCheckpoint, SyncQueueDepth};

/// Recurrence expansion within the maintained window.
pub mod expand;
/// The lossless content-line tree.
pub mod ical;
/// Calendar data as iCalendar requests, replies and cancellations.
pub mod itip;
/// Resources read as normalized events.
pub mod normalize;
/// Lease-fenced durable sync of CalDAV collections.
pub mod sync;
/// DATE, DATE-TIME, DURATION and `TZID` values.
pub mod values;
/// `VTIMEZONE` generation.
pub mod vtimezone;
/// Macro's changes as edits of a resource tree.
pub mod write;

/// Who delivers invitations and replies for an account (plan §9.1).
#[cfg_attr(feature = "schema", derive(utoipa::ToSchema))]
// The booking pages' `SchedulingMode` (calendar_scheduling) owns that name.
#[cfg_attr(feature = "schema", schema(as = CalDavSchedulingMode))]
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SchedulingMode {
    /// The provider sends iTIP itself (RFC 6638 or its own notifications).
    Server,
    /// Macro sends iMIP through the inbox's mail.
    Client,
}

impl SchedulingMode {
    /// The stored value.
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Server => "server",
            Self::Client => "client",
        }
    }

    /// Parse a stored value.
    pub fn parse(value: &str) -> Option<Self> {
        match value {
            "server" => Some(Self::Server),
            "client" => Some(Self::Client),
            _ => None,
        }
    }
}

/// A configured scheduling mode for one origin (`CALDAV_SCHEDULING_MODES`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ConfiguredScheduling {
    /// Always this mode.
    Fixed(SchedulingMode),
    /// Detect: server when the provider advertises auto-scheduling and a
    /// schedule outbox.
    Auto,
}

/// Resolve an account's mode: the configured override for its origin, else
/// detection (plan §9.1).
pub fn scheduling_mode(
    configured: Option<ConfiguredScheduling>,
    features: &CalDavServerFeatures,
) -> SchedulingMode {
    match configured {
        Some(ConfiguredScheduling::Fixed(mode)) => mode,
        Some(ConfiguredScheduling::Auto) | None => {
            if features.auto_schedule && features.schedule_outbox {
                SchedulingMode::Server
            } else {
                SchedulingMode::Client
            }
        }
    }
}

/// What a server was found to support when the account was linked. Stored
/// per account; behavior follows it, never a provider name.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct CalDavServerFeatures {
    /// RFC 6578 `sync-collection` reports.
    pub sync_collection: bool,
    /// RFC 4791 `calendar-multiget` reports.
    pub multiget: bool,
    /// CalendarServer `getctag`.
    pub ctag: bool,
    /// `calendar-auto-schedule` in the `DAV` header.
    pub auto_schedule: bool,
    /// The principal has a `schedule-outbox-URL`.
    pub schedule_outbox: bool,
    /// Server-side `calendar-query` filters (such as on `UID`) are honored.
    /// The profile table may only turn this off; writes never rely on it.
    pub trusts_query_filters: bool,
    /// A PUT's href is where the resource is stored. When false, the stored
    /// href is found through a sync listing and a UID-matched read.
    pub stable_put_href: bool,
}

/// One calendar collection found in the calendar home.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CalDavCollectionFacts {
    /// Collection path (starts and ends with `/`).
    pub path: String,
    /// `displayname`, or the last path segment.
    pub name: String,
    /// `calendar-description`.
    pub description: Option<String>,
    /// Apple `calendar-color`, as `#rrggbb`.
    pub color: Option<String>,
    /// `calendar-timezone` as an IANA name.
    pub time_zone: Option<String>,
    /// The account may write events.
    pub writable: bool,
    /// The collection lives in the account's own calendar home.
    pub in_home: bool,
    /// A subscribed (web) calendar.
    pub subscription: bool,
    /// CalendarServer `getctag`.
    pub ctag: Option<String>,
    /// RFC 6578 sync token.
    pub sync_token: Option<String>,
}

impl CalDavCollectionFacts {
    /// `calendars.access_role` for this collection: `owner` for a writable
    /// collection in the account's home, `writer` for another writable one,
    /// `reader` otherwise. Sync writes the same value into every source's
    /// `provider_access_role`, as team reads require.
    pub fn access_role(&self) -> &'static str {
        match (self.writable, self.in_home) {
            (true, true) => "owner",
            (true, false) => "writer",
            (false, _) => "reader",
        }
    }
}

/// Everything discovery learned about an account.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CalDavAccountFacts {
    /// `current-user-principal` path.
    pub principal_path: String,
    /// `calendar-home-set` path.
    pub calendar_home_path: String,
    /// `calendar-user-address-set`: lower-cased, deduplicated, no `mailto:`.
    pub addresses: Vec<String>,
    /// VEVENT collections (schedule inbox/outbox and VTODO-only excluded).
    pub collections: Vec<CalDavCollectionFacts>,
    /// Detected capabilities.
    pub features: CalDavServerFeatures,
}

/// How a calendar's changes are listed.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ChangeMode {
    /// RFC 6578 `sync-collection`.
    SyncCollection,
    /// `calendar-query` over the window, diffed against stored members.
    Query,
}

/// One listed resource.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Member {
    /// Resource path, directly under its collection.
    pub href: String,
    /// Its ETag as listed, when the server sent one.
    pub etag: Option<String>,
}

/// One `sync-collection` answer, all truncation pages followed.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct SyncPage {
    /// New or changed members.
    pub members: Vec<Member>,
    /// Removed hrefs.
    pub removed: Vec<String>,
    /// The token to commit once the changes are stored.
    pub token: Option<String>,
}

/// A collection's change markers.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct CollectionState {
    /// CalendarServer `getctag`.
    pub ctag: Option<String>,
    /// RFC 6578 token.
    pub sync_token: Option<String>,
}

/// One resource read for sync.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CalDavRead {
    /// The current event, normalized.
    Refreshed {
        /// The ETag read with it, when strong.
        etag: Option<String>,
        /// The resource's UID.
        ical_uid: String,
        /// What the calendar stores.
        upsert: Box<CalendarEventUpsert>,
        /// Instances Macro left out.
        skipped: Vec<SkippedOccurrence>,
    },
    /// A task or journal entry: a member without a projection.
    NotAnEvent {
        /// The ETag read with it.
        etag: Option<String>,
    },
    /// The resource no longer exists.
    Gone,
    /// Macro cannot read it: skip it and retire a stored copy.
    Unreadable {
        /// The ETag read with it.
        etag: Option<String>,
        /// The rejected property path.
        field: String,
    },
}

/// One lease on an account discovery or a calendar's sync round.
#[derive(Debug, Clone)]
pub struct CalDavCalendarLease {
    /// Work row id.
    pub id: Uuid,
    /// Compare-and-swap lease identity.
    pub lease_id: Uuid,
    /// `grant_generation` is the credential generation.
    pub binding: CalendarGrantBinding,
    /// Account id.
    pub account_id: Uuid,
    /// Owner of the projections.
    pub owner_id: String,
    /// Identity the token provider mints credentials for.
    pub token_identity: CalendarLinkTokenIdentity,
    /// `None` for discovery.
    pub target: Option<ProviderCalendarTarget>,
    /// Whether this is the account's primary collection.
    pub is_primary: bool,
    /// How changes are listed, once known.
    pub change_mode: Option<ChangeMode>,
    /// Committed sync token.
    pub sync_token: Option<String>,
    /// Committed ctag.
    pub ctag: Option<String>,
    /// The round lists every member and prunes what it did not see.
    pub full_scan: bool,
    /// A first import's near window is imported.
    pub near_window_done: bool,
    /// This round's listing is staged.
    pub listed: bool,
    /// Hrefs still to fetch this round.
    pub pending_hrefs: Vec<String>,
    /// Token committed when the round finishes.
    pub pending_token: Option<String>,
    /// Scan identity members are stamped with.
    pub scan_id: Uuid,
    /// Reader revision of the leasing worker.
    pub reader_revision: i16,
    /// The collection is read-only.
    pub read_only: bool,
    /// The account's capabilities.
    pub features: CalDavServerFeatures,
    /// Read context for normalization.
    pub context: normalize::NormalizeContext,
    /// The server origin the account is bound to.
    pub server_origin: String,
    /// The collection the administrator chose, which discovery requires
    /// to stay writable.
    pub primary_collection: String,
}

/// Provider reads with normalized results and no persistence policy.
pub trait CalDavCalendarReader: Send + Sync + 'static {
    /// Raise when normalization learns to read resources an older revision
    /// skipped: those are read again once.
    const READER_REVISION: i16;
    /// Discover the account's principal, home, addresses, collections and
    /// capabilities. `collection` must be among the writable collections.
    fn discover(
        &self,
        auth: &str,
        origin: &str,
        collection: &str,
    ) -> impl Future<Output = Result<CalDavAccountFacts, CalendarProviderError>> + Send;
    /// The collection's ctag and sync token.
    fn collection_state(
        &self,
        auth: &str,
        origin: &str,
        target: &ProviderCalendarTarget,
    ) -> impl Future<Output = Result<CollectionState, CalendarProviderError>> + Send;
    /// RFC 6578 changes since `token` (`None` lists everything), following
    /// truncation pages.
    fn changes(
        &self,
        auth: &str,
        origin: &str,
        target: &ProviderCalendarTarget,
        token: Option<&str>,
    ) -> impl Future<Output = Result<SyncPage, CalendarProviderError>> + Send;
    /// Members with an instance in `range` (`calendar-query`, ETags only).
    /// The range is a hint for ordering and for listing without
    /// sync-collection; it is never trusted for deletion beyond the window.
    fn window(
        &self,
        auth: &str,
        origin: &str,
        target: &ProviderCalendarTarget,
        range: &OccurrenceRange,
    ) -> impl Future<Output = Result<Vec<Member>, CalendarProviderError>> + Send;
    /// Fetch and normalize; one result per href, in order.
    fn read(
        &self,
        auth: &str,
        origin: &str,
        target: &ProviderCalendarTarget,
        ctx: &normalize::NormalizeContext,
        hrefs: &[String],
    ) -> impl Future<Output = Result<Vec<(String, CalDavRead)>, CalendarProviderError>> + Send;
}

/// A durable step of a calendar round.
#[derive(Debug, Clone)]
pub enum CalDavProgress {
    /// The listing is durable: members stamped with the scan, the hrefs to
    /// fetch (nearest first on a first import), and the token to commit at
    /// the end.
    Listed {
        /// Listed members.
        members: Vec<Member>,
        /// Removed hrefs (their sources retire).
        removed: Vec<String>,
        /// Hrefs to fetch, in order.
        fetch: Vec<String>,
        /// Token to commit at the end.
        token: Option<String>,
        /// Ctag to commit at the end.
        ctag: Option<String>,
        /// How the listing was made.
        mode: ChangeMode,
        /// Whether this listing was a first import's near window.
        near_window: bool,
    },
    /// Fetched hrefs: their upserts commit under the fence and members'
    /// ETags are set.
    Fetched {
        /// One result per fetched href.
        results: Vec<(String, CalDavRead)>,
    },
    /// Nothing changed: reschedule.
    Unchanged {
        /// The token read.
        token: Option<String>,
        /// The ctag read.
        ctag: Option<String>,
    },
    /// Commit the round: token, prune on a full scan, synced markers.
    Finish,
    /// The token expired: rescan fully, keeping projections until the scan
    /// prunes.
    Reset,
    /// The round would remove or replace more events than the bound allows
    /// (plan §6.5): hold the calendar for review.
    HoldForReview,
}

/// What a failure did.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct CalDavFailureOutcome {
    /// The calendar's error badge showed or changed.
    pub badge_changed: bool,
    /// A second consecutive 401 rejected the credentials.
    pub reauth_now: bool,
}

/// CalDAV persistence: leases, fenced checkpoints and failures.
pub trait CalDavCalendarRepository: CalendarRepository {
    /// Run maintenance and claim one due work row for a worker at
    /// `reader_revision`.
    fn claim_caldav_calendar(
        &self,
        lease_id: Uuid,
        range: OccurrenceRange,
        reader_revision: i16,
    ) -> impl Future<Output = Result<Option<CalDavCalendarLease>, Report>> + Send;
    /// Extend a live lease; fails once fenced.
    fn renew_caldav_calendar(
        &self,
        lease: &CalDavCalendarLease,
    ) -> impl Future<Output = Result<(), Report>> + Send;
    /// Commit discovery: collections, addresses, features, scheduling mode.
    fn commit_caldav_discovery(
        &self,
        lease: &CalDavCalendarLease,
        facts: CalDavAccountFacts,
    ) -> impl Future<Output = Result<CalendarsChange, Report>> + Send;
    /// Advance one fenced step.
    fn checkpoint_caldav_calendar(
        &self,
        lease: &CalDavCalendarLease,
        progress: CalDavProgress,
    ) -> impl Future<Output = Result<SyncCheckpoint, Report>> + Send;
    /// Record a failure and release the lease with backoff. `auth_failure`
    /// applies the two-strike rule.
    fn fail_caldav_calendar(
        &self,
        lease: &CalDavCalendarLease,
        kind: CalendarProviderErrorKind,
        auth_failure: bool,
    ) -> impl Future<Output = Result<CalDavFailureOutcome, Report>> + Send;
    /// Release the lease to retry after `delay`, recording no failure.
    fn defer_caldav_calendar(
        &self,
        lease: &CalDavCalendarLease,
        delay: std::time::Duration,
    ) -> impl Future<Output = Result<(), Report>> + Send;
    /// Claimable work waiting.
    fn caldav_queue_depth(&self) -> impl Future<Output = Result<SyncQueueDepth, Report>> + Send;
    /// Stored members of the leased calendar (href, etag, UID), for the
    /// per-round write bound and for UID-matched reads.
    fn caldav_members(
        &self,
        lease: &CalDavCalendarLease,
    ) -> impl Future<Output = Result<Vec<StoredMember>, Report>> + Send;
}

/// A member as stored.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StoredMember {
    /// Resource path.
    pub href: String,
    /// Last ETag read.
    pub etag: Option<String>,
    /// UID read from it.
    pub ical_uid: Option<String>,
}

/// Most events one round may remove or replace before it stops for review
/// (plan §6.5): 10 events, or 20% of the calendar when that is more.
pub fn exceeds_round_bound(changed: usize, calendar_size: usize) -> bool {
    const ABSOLUTE: usize = 10;
    let relative = calendar_size / 5;
    changed > ABSOLUTE.max(relative)
}

/// The state of a stored credential.
#[cfg_attr(feature = "schema", derive(utoipa::ToSchema))]
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CredentialState {
    /// Saved, not yet used successfully.
    Unverified,
    /// Last used successfully.
    Valid,
    /// Rejected twice in a row: the administrator must replace it.
    Rejected,
}

impl CredentialState {
    /// Parse a stored value.
    pub fn parse(value: &str) -> Option<Self> {
        match value {
            "unverified" => Some(Self::Unverified),
            "valid" => Some(Self::Valid),
            "rejected" => Some(Self::Rejected),
            _ => None,
        }
    }
}

/// A sealed credential and the account facts stored with it.
#[derive(Clone)]
pub struct StoredCredential {
    /// The inbox's link.
    pub link_id: Uuid,
    /// Owner (`email_links.macro_id` when written).
    pub user_id: String,
    /// The inbox's address.
    pub link_email: String,
    /// Credential generation.
    pub generation: i64,
    /// Profile id the administrator chose.
    pub provider: String,
    /// `https://host[:port]`.
    pub server_origin: String,
    /// Login.
    pub username: String,
    /// `version || nonce || ciphertext` from `sealed_credentials`.
    pub password_ciphertext: Vec<u8>,
    /// The sealing key.
    pub key_id: u8,
    /// The administrator's collection.
    pub primary_collection_path: String,
    /// The account's addresses.
    pub addresses: Vec<String>,
    /// Scheduling mode.
    pub scheduling_mode: SchedulingMode,
    /// Capabilities.
    pub features: CalDavServerFeatures,
    /// State.
    pub state: CredentialState,
}

impl std::fmt::Debug for StoredCredential {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("StoredCredential")
            .field("link_id", &self.link_id)
            .field("generation", &self.generation)
            .field("state", &self.state)
            .finish_non_exhaustive()
    }
}

/// A credential to store, sealed already.
#[derive(Clone)]
pub struct NewCredential {
    /// The inbox's link.
    pub link_id: Uuid,
    /// Owner; must equal `email_links.macro_id`.
    pub user_id: String,
    /// Profile id.
    pub provider: String,
    /// `https://host[:port]`.
    pub server_origin: String,
    /// Login.
    pub username: String,
    /// Sealed password.
    pub password_ciphertext: Vec<u8>,
    /// Sealing key.
    pub key_id: u8,
    /// Discovery facts.
    pub facts: CalDavAccountFacts,
    /// The collection the administrator chose.
    pub primary_collection_path: String,
    /// Resolved scheduling mode.
    pub scheduling_mode: SchedulingMode,
}

/// The inbox a credential is for.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ManagedLink {
    /// `email_links.macro_id`.
    pub user_id: String,
    /// The inbox's address.
    pub email_address: String,
    /// Active IMAP link (not disconnecting or deleting).
    pub active_imap: bool,
}

/// What an upsert did.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct StoredGeneration {
    /// The credential generation now stored.
    pub generation: i64,
    /// Whether the stored credential changed (a re-save of the same login,
    /// password and collection does not).
    pub changed: bool,
}

/// An account's state for the administrator's dialog and the web.
#[cfg_attr(feature = "schema", derive(utoipa::ToSchema))]
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CalDavAccountStatus {
    /// The inbox's link.
    pub link_id: Uuid,
    /// The inbox's address.
    pub email_address: String,
    /// Credential state.
    pub state: CredentialState,
    /// `calendar_accounts.sync_status`.
    pub sync_status: String,
    /// When every calendar last finished a round.
    pub last_synced_at: Option<chrono::DateTime<chrono::Utc>>,
    /// A failure class (`credentials_rejected`, `sync_failed`), never text.
    pub failure: Option<String>,
    /// Scheduling mode.
    pub scheduling_mode: SchedulingMode,
}

/// Credential custody: written only by the administrator's internal route,
/// read by the token provider and the mutation adapter.
pub trait CalDavCredentialRepository: Send + Sync + 'static {
    /// The link a credential would be stored for.
    fn managed_link(
        &self,
        link_id: Uuid,
    ) -> impl Future<Output = Result<Option<ManagedLink>, Report>> + Send;
    /// The stored credential.
    fn caldav_credential(
        &self,
        link_id: Uuid,
    ) -> impl Future<Output = Result<Option<StoredCredential>, Report>> + Send;
    /// Store a credential in one transaction with the link row locked:
    /// raise the generation, set `state='valid'`, upsert the account and the
    /// discovery work, and reset every work row of the account. A caller
    /// that found the same login, password and collection stored passes
    /// `unchanged` and nothing is written.
    fn store_caldav_credential(
        &self,
        credential: NewCredential,
        unchanged: bool,
    ) -> impl Future<Output = Result<Option<StoredGeneration>, Report>> + Send;
    /// Remove the credential and disable the account's calendars.
    fn remove_caldav_credential(
        &self,
        link_id: Uuid,
    ) -> impl Future<Output = Result<bool, Report>> + Send;
    /// Re-seal: replace a credential's ciphertext, only at `generation`.
    fn reseal_caldav_credential(
        &self,
        link_id: Uuid,
        generation: i64,
        password_ciphertext: Vec<u8>,
        key_id: u8,
    ) -> impl Future<Output = Result<bool, Report>> + Send;
    /// Links whose credential is sealed with a key other than `current`.
    fn caldav_credentials_to_reseal(
        &self,
        current: u8,
    ) -> impl Future<Output = Result<Vec<Uuid>, Report>> + Send;
    /// One account's status.
    fn caldav_account_status(
        &self,
        link_id: Uuid,
    ) -> impl Future<Output = Result<Option<CalDavAccountStatus>, Report>> + Send;
    /// The requester's own CalDAV accounts.
    fn caldav_accounts_of(
        &self,
        user_id: &str,
    ) -> impl Future<Output = Result<Vec<CalDavAccountStatus>, Report>> + Send;
}

/// The method of a queued scheduling message.
#[cfg_attr(feature = "schema", derive(utoipa::ToSchema))]
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "UPPERCASE")]
pub enum OutboxMethod {
    /// Invitation or update.
    Request,
    /// Cancellation.
    Cancel,
    /// Answer.
    Reply,
}

impl From<itip::ItipMethod> for OutboxMethod {
    fn from(method: itip::ItipMethod) -> Self {
        match method {
            itip::ItipMethod::Request => Self::Request,
            itip::ItipMethod::Cancel => Self::Cancel,
            itip::ItipMethod::Reply => Self::Reply,
        }
    }
}

/// A scheduling message Macro sends for a client-scheduled account.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct OutboxMessage {
    /// Also the mail service's idempotency key.
    pub id: Uuid,
    /// The inbox that sends it.
    pub link_id: Uuid,
    /// Its owner.
    pub user_id: String,
    /// The UID it concerns.
    pub ical_uid: String,
    /// Method.
    pub method: OutboxMethod,
    /// Recipient addresses (1–100).
    pub recipients: Vec<String>,
    /// Mail subject.
    pub subject: String,
    /// Plain-text body.
    pub body_text: String,
    /// Calendar object.
    pub ics: String,
}

/// A message the sender holds a lease on.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ClaimedOutboxMessage {
    /// The message.
    pub message: OutboxMessage,
    /// Lease identity.
    pub lease_id: Uuid,
    /// Attempts before this one.
    pub attempts: i32,
}

/// An invitation mail that could not be delivered, for the event warning.
#[cfg_attr(feature = "schema", derive(utoipa::ToSchema))]
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeliveryFailure {
    /// Outbox id (retry target).
    pub id: Uuid,
    /// The sending inbox.
    pub link_id: Uuid,
    /// The UID it concerns.
    pub ical_uid: String,
    /// Method.
    pub method: OutboxMethod,
    /// How many recipients it had.
    pub recipient_count: i32,
    /// When it was given up.
    pub failed_at: chrono::DateTime<chrono::Utc>,
}

/// The durable scheduling-mail outbox.
pub trait CalDavItipOutbox: Send + Sync + 'static {
    /// Queue messages; an id already queued is skipped (idempotent).
    fn enqueue_itip(
        &self,
        messages: Vec<OutboxMessage>,
    ) -> impl Future<Output = Result<(), Report>> + Send;
    /// Lease up to `limit` due messages for two minutes.
    fn claim_itip(
        &self,
        lease_id: Uuid,
        limit: i64,
    ) -> impl Future<Output = Result<Vec<ClaimedOutboxMessage>, Report>> + Send;
    /// Mark sent.
    fn complete_itip(
        &self,
        claimed: &ClaimedOutboxMessage,
    ) -> impl Future<Output = Result<(), Report>> + Send;
    /// Retry after `delay`, recording a fixed error kind.
    fn retry_itip(
        &self,
        claimed: &ClaimedOutboxMessage,
        delay: std::time::Duration,
        error_kind: &'static str,
    ) -> impl Future<Output = Result<(), Report>> + Send;
    /// Give up, recording a fixed error kind.
    fn fail_itip(
        &self,
        claimed: &ClaimedOutboxMessage,
        error_kind: &'static str,
    ) -> impl Future<Output = Result<(), Report>> + Send;
    /// The user's failed messages of the last 30 days.
    fn delivery_failures(
        &self,
        user_id: &str,
    ) -> impl Future<Output = Result<Vec<DeliveryFailure>, Report>> + Send;
    /// Queue a failed message of the user's again; false when none.
    fn retry_delivery_failure(
        &self,
        user_id: &str,
        id: Uuid,
    ) -> impl Future<Output = Result<bool, Report>> + Send;
}

/// Why a scheduling mail was not accepted.
#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub enum SchedulingMailError {
    /// Retry later.
    #[error("scheduling mail unavailable")]
    Transient,
    /// Never retry (invalid, or the inbox is not active).
    #[error("scheduling mail refused")]
    Permanent,
}

/// The mail service's scheduling-message route (interface I4).
pub trait SchedulingMailSender: Send + Sync + 'static {
    /// Send once per `message.id`.
    fn send(
        &self,
        message: &OutboxMessage,
    ) -> impl Future<Output = Result<(), SchedulingMailError>> + Send;
}

/// Facts a CalDAV write needs about its account and calendar.
#[derive(Debug, Clone)]
pub struct CalDavWriteFacts {
    /// `https://host[:port]`.
    pub server_origin: String,
    /// Profile id.
    pub provider: String,
    /// Scheduling mode.
    pub scheduling_mode: SchedulingMode,
    /// Capabilities.
    pub features: CalDavServerFeatures,
    /// Read context (addresses, link email, calendar zone).
    pub context: normalize::NormalizeContext,
    /// Owner.
    pub user_id: String,
    /// The inbox's display name for `ORGANIZER;CN=`.
    pub display_name: Option<String>,
}

/// Where a received scheduling message for a UID applies.
#[derive(Debug, Clone)]
pub struct CalDavItipTarget {
    /// The writable calendar holding the UID, else the primary calendar.
    pub target: ProviderCalendarTarget,
    /// Credential identity for the account.
    pub token_identity: CalendarLinkTokenIdentity,
    /// The member holding the UID, when the calendar holds it.
    pub member: Option<StoredMember>,
}

/// Account facts for writes, read per mutation.
pub trait CalDavWriteFactsReader: Send + Sync + 'static {
    /// Where a received message for `ical_uid` on `link_id`'s account
    /// applies; `None` when the link has no usable CalDAV account.
    fn caldav_itip_target(
        &self,
        link_id: Uuid,
        ical_uid: &str,
        range: OccurrenceRange,
    ) -> impl Future<Output = Result<Option<CalDavItipTarget>, Report>> + Send;
    /// Whether `email` is a current teammate of `user_id` (a member of one
    /// of the user's teams), for auto-adding received invitations.
    fn caldav_is_teammate(
        &self,
        user_id: &str,
        email: &str,
    ) -> impl Future<Output = Result<bool, Report>> + Send;
    /// The facts for `link_id`'s account and `calendar_id`.
    fn caldav_write_facts(
        &self,
        link_id: Uuid,
        calendar_id: Uuid,
    ) -> impl Future<Output = Result<Option<CalDavWriteFacts>, Report>> + Send;
    /// The stored member at `href`, whose UID a write must match before it
    /// replaces or deletes the resource.
    fn caldav_member_by_href(
        &self,
        calendar_id: Uuid,
        href: &str,
    ) -> impl Future<Output = Result<Option<StoredMember>, Report>> + Send;
    /// Stored members of a calendar with the UID, for UID-matched lookups.
    fn caldav_member_by_uid(
        &self,
        calendar_id: Uuid,
        ical_uid: &str,
    ) -> impl Future<Output = Result<Option<StoredMember>, Report>> + Send;
}

/// The error a provider error kind maps to for sync failures.
pub fn is_auth_failure(error: &CalendarProviderError) -> bool {
    error.kind() == CalendarProviderErrorKind::ReauthRequired
}

#[cfg(test)]
mod test;
