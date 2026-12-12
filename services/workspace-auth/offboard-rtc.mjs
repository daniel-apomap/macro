import { RoomServiceClient, ServerError } from 'livekit-server-sdk';

// Operator job only. Never pass the room administration secret to auth pods.
export async function disconnectParticipant(room, userId) {
  const { LIVEKIT_API_KEY, LIVEKIT_API_SECRET } = process.env;
  if (!LIVEKIT_API_KEY || !LIVEKIT_API_SECRET)
    throw new Error('Active call requires LIVEKIT_API_KEY and LIVEKIT_API_SECRET');
  const rtc = new RoomServiceClient(
    'http://workspace-livekit:7880',
    LIVEKIT_API_KEY,
    LIVEKIT_API_SECRET,
  );
  try {
    await rtc.removeParticipant(room, userId);
  } catch (error) {
    // The participant or room can disappear between the lookup and removal.
    if (!(error instanceof ServerError && error.code === 'not_found'))
      throw new Error('LiveKit participant removal failed');
  }
}
