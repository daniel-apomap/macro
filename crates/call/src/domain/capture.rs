//! Private workspace call capture status and explicit organizer consent.
//!
//! An organizer starts capture, may stop it, and may start it again after a
//! stop. Stops and restarts reuse the owner recording's stop and resume, so
//! each restart records into a new part and a late recorder is refused.

use chrono::{DateTime, Utc};

/// The features the organizer saw and chose before sending the request.
#[derive(Clone, Copy, serde::Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CaptureSelection {
    /// Record the call in the private object store.
    pub recording: bool,
    /// Send call audio to the approved transcription provider.
    pub transcription: bool,
}

/// Per-feature live status. Unknown is conservative: a timed-out start may
/// already have reached the media server.
#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub enum CaptureState {
    /// This installation does not offer the feature.
    Unavailable,
    /// No start was requested for this feature.
    Off,
    /// An organizer authorized capture, but it has not been confirmed.
    Starting,
    /// The media server or transcriber acknowledged the start.
    Active,
    /// The media server or transcriber acknowledged the end.
    Finished,
    /// The outcome could not be confirmed. Do not retry automatically.
    Unknown,
}

/// Persisted state of a single opt-in. The original call identity never changes.
pub struct CaptureAttempt {
    /// Start request time, used to distinguish a slow from an unconfirmed start.
    pub requested_at: DateTime<Utc>,
    /// Recording state.
    pub recording: CaptureState,
    /// Transcription state.
    pub transcription: CaptureState,
}

/// The client can read status without receiving identities or media credentials.
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CaptureStatus {
    /// The exact active call these states describe, if one has started.
    pub call_id: Option<uuid::Uuid>,
    /// Recording status.
    pub recording: CaptureState,
    /// Transcription status.
    pub transcription: CaptureState,
    /// Viewer may start capture: the first opt-in, or again after a stop.
    pub can_start: bool,
    /// Viewer may stop the capture that runs, starts, or may run.
    pub can_stop: bool,
}

impl CaptureState {
    /// Whether a recorder or transcriber runs, is starting, or may run.
    pub fn may_run(self) -> bool {
        matches!(self, Self::Starting | Self::Active | Self::Unknown)
    }
}

/// Internal status update sent by the private transcriber.
#[derive(Clone, Copy, serde::Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TranscriberStatus {
    /// Atomically take the one authorized transcription start before audio opens.
    Ready,
    /// The worker stopped receiving audio and closed its sessions.
    Finished,
    /// The worker encountered a failure.
    Failed,
}
