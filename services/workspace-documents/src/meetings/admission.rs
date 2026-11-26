//! Private invitations only admit workspace members to standalone meetings.
//! Channel membership and ringing are separate policies, not link grants.
use call::domain::{
    meetings::{Meeting, MeetingToken},
    models::CallError,
    ports::CallService,
};

pub(super) async fn resolve(
    calls: &impl CallService,
    invitation: MeetingToken,
) -> Result<Meeting, CallError> {
    let meeting = calls.get_meeting(invitation).await?;
    if meeting.channel_id.is_some() || meeting.channel_call_id.is_some() {
        return Err(CallError::Forbidden(
            "Not a standalone workspace meeting".into(),
        ));
    }
    Ok(meeting)
}
