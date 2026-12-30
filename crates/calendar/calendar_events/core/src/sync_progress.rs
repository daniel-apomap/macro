//! Provider-neutral progress types shared by the durable calendar syncs
//! (Outlook and CalDAV). `domain::outlook` re-exports them under their
//! original Outlook names so upstream code keeps compiling unchanged.

/// What a claim changed about the account's calendars, for their viewers: a
/// discovery's calendars, or a calendar's sync error badge.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct CalendarsChange {
    /// A calendar was added, removed or changed, so viewers refetch.
    pub changed: bool,
    /// The change may move teammates' out-of-office rows: a discovery's
    /// calendar changes, by the rule Google's calendar list follows, or a
    /// sync error badge.
    pub team_ooo_changed: bool,
}

impl CalendarsChange {
    /// A calendar's sync error badge showed, changed or cleared. Its sync
    /// failures are a coverage failure for teammates' out-of-office rows,
    /// which leave out an account or calendar with a stored error from its
    /// first failure, so the hint cannot certify their rows unchanged.
    pub const SYNC_ERROR_BADGE: Self = Self {
        changed: true,
        team_ooo_changed: true,
    };
}

/// One occurrence, single event or resource a provider listing names.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PageMember {
    /// Provider occurrence/single ID, or a CalDAV href.
    pub provider_id: String,
    /// Normalized master/single ID, or the CalDAV href again.
    pub master_id: String,
    /// Its start and end, when the listing carries a time Macro can read.
    pub occurs: Option<(chrono::DateTime<chrono::Utc>, chrono::DateTime<chrono::Utc>)>,
}

/// The master/single IDs a first import's near-window page lists, each once,
/// in the order it reads them: the event closest to `now` first, so this week
/// arrives before the rest of the two months. A series counts by its nearest
/// listed occurrence and an event under way is at distance zero. Members
/// without a readable time come last, by ID, the order every other page reads.
pub fn nearest_first(members: &[PageMember], now: chrono::DateTime<chrono::Utc>) -> Vec<String> {
    let mut nearest = std::collections::BTreeMap::<&str, Option<chrono::TimeDelta>>::new();
    for member in members {
        let distance = member.occurs.map(|(starts_at, ends_at)| {
            if now < starts_at {
                starts_at - now
            } else if now < ends_at {
                chrono::TimeDelta::zero()
            } else {
                now - ends_at
            }
        });
        let entry = nearest.entry(&member.master_id).or_insert(distance);
        *entry = match (*entry, distance) {
            (Some(known), Some(distance)) => Some(known.min(distance)),
            (known, distance) => known.or(distance),
        };
    }
    let mut order: Vec<_> = nearest.into_iter().collect();
    order.sort_by_key(|(_, distance)| (distance.is_none(), *distance));
    order.into_iter().map(|(id, _)| id.to_owned()).collect()
}

/// What a committed checkpoint completed besides its own step.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SyncCheckpoint {
    /// A step inside a round, or the end of one of its pages.
    Step {
        /// Whether progress cleared a visible retry warning.
        cleared_sync_error: bool,
    },
    /// A first import's near window is in; the whole window is listed next.
    NearWindowImported {
        /// Whether progress cleared a visible retry warning.
        cleared_sync_error: bool,
    },
    /// The round finished and the calendar is synced.
    RoundFinished {
        /// Whether this was the calendar's first sync.
        first_sync: bool,
        /// Whether the round cleared a sync error badge the calendar showed.
        cleared_sync_error: bool,
    },
}

/// An occurrence left out of an imported series.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SkippedOccurrence {
    /// The provider's id of the occurrence (Graph's id, or a CalDAV
    /// `RECURRENCE-ID` key).
    pub provider_id: String,
    /// The provider property Macro rejected, such as Graph's
    /// `instances.originalStart.missing` or iCalendar's `RECURRENCE-ID.RANGE`.
    pub field: String,
}

/// The claimable work waiting for a provider sync loop.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct SyncQueueDepth {
    /// Due, unleased work rows of accounts a claim may take.
    pub due_items: i64,
    /// How long the longest-waiting of them has been due, when any is.
    pub oldest_due_seconds: Option<i64>,
}
