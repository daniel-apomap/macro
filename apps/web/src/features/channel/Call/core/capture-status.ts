import type {
  CallRecordingStatus,
  RecordingChangeKind,
} from '../primitives/create-call-recording';
import type { CaptureStatus } from '../queries/capture';

export type CaptureDisplayStatus =
  | CallRecordingStatus
  | 'transcribing'
  | 'starting'
  | 'unknown';

export type CaptureMode = 'recording' | 'transcription' | 'both';

/** Capabilities determine what a start will request, not what is running. */
export function captureMode(
  capture: CaptureStatus | undefined
): CaptureMode | undefined {
  if (!capture) return;
  if (capture.recording === 'unavailable')
    return capture.transcription === 'unavailable'
      ? undefined
      : 'transcription';
  return capture.transcription === 'unavailable' ? 'recording' : 'both';
}

/** A start request is not an acknowledgement from either worker. */
export function captureRecordingStatus(
  capture: CaptureStatus | undefined,
  pending: RecordingChangeKind | null = null,
  stale = false
): CaptureDisplayStatus {
  if (stale) return 'unknown';
  if (!capture) return 'off';
  const { recording, transcription } = capture;
  if (recording === 'active') return 'recording';
  if (transcription === 'active') return 'transcribing';
  if (recording === 'unknown' || transcription === 'unknown') return 'unknown';
  if (
    pending === 'resume' ||
    recording === 'starting' ||
    transcription === 'starting'
  )
    return 'starting';
  if (recording === 'finished' || transcription === 'finished')
    return 'stopped';
  return 'off';
}

/** A failed poll invalidates the last start offer, but not a possible Stop. */
export function captureControls(
  capture: CaptureStatus | undefined,
  pending: RecordingChangeKind | null,
  stale: boolean
) {
  const mode = captureMode(capture);
  const status = captureRecordingStatus(capture, pending, stale);
  const canStart = !pending && !stale && !!mode && !!capture?.canStart;
  return {
    mode,
    status,
    canStart,
    canStop: !pending && !!capture?.canStop,
    canResume: status === 'stopped' && canStart,
  };
}
