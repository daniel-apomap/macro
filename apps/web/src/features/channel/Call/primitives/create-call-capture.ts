import { fireAndForget } from '@core/util/fireAndForget';
import { useQueryAccount } from '@queries/auth/use-query-account';
import { queryClient } from '@queries/client';
import { useQuery } from '@tanstack/solid-query';
import { type Accessor, createSignal } from 'solid-js';
import {
  type CaptureState,
  type CaptureStatus,
  type CaptureTarget,
  captureQueryOptions,
  startCallCapture,
  stopCallCapture,
} from '../queries/capture';
import type {
  CallRecordingStatus,
  RecordingChangeKind,
} from './create-call-recording';

/** A recorder or transcriber runs, starts, or may run. */
export function captureRuns(state: CaptureState | undefined) {
  return state === 'starting' || state === 'active' || state === 'unknown';
}

/** What a capture status means for the call's recording controls. */
export function captureRecordingStatus(
  capture: CaptureStatus | undefined
): CallRecordingStatus {
  if (!capture) return 'off';
  if (captureRuns(capture.recording) || captureRuns(capture.transcription))
    return 'recording';
  return capture.recording === 'finished' ||
    capture.transcription === 'finished'
    ? 'stopped'
    : 'off';
}

/**
 * A self-hosted call's organizer capture in the shape of the owner recording
 * that the call's pill, phone chip, More menu items and confirm dialogs read.
 * It is `recording` while anything runs, starts or may run, `stopped` once an
 * organizer stopped it, and `off` until someone starts it. Every participant,
 * guests included, polls the same status, so everyone sees the same state.
 *
 * Starting asks for every feature the installation offers. After a stop the
 * same request starts it again in a new part.
 */
export function createCallCapture(options: {
  callId: Accessor<string | null | undefined>;
  /** A guest reads status through their standalone meeting link. */
  guestShareToken: Accessor<string | undefined>;
}) {
  const account = useQueryAccount();
  const key = () => [
    'private-call-capture',
    options.callId(),
    options.guestShareToken(),
    account()?.userId,
    account()?.session,
  ];
  const target = (): CaptureTarget | undefined => {
    const shareToken = options.guestShareToken();
    if (shareToken) return { shareToken, member: false };
    const callId = options.callId();
    return callId && account() ? { callId } : undefined;
  };
  const query = useQuery(() => captureQueryOptions(key(), target()));
  const capture = () => {
    const callId = options.callId();
    const data = query.data;
    return callId && data?.callId === callId ? data : undefined;
  };
  const [changing, setChanging] = createSignal<RecordingChangeKind | null>(
    null
  );

  const status = () => captureRecordingStatus(capture());
  const starting = () =>
    capture()?.recording === 'starting' ||
    capture()?.transcription === 'starting';
  /** The organizer's own change, or a start the server has not confirmed. */
  const pending = (): RecordingChangeKind | null =>
    changing() ?? (starting() ? 'resume' : null);
  const canStart = () => !changing() && !!capture()?.canStart;
  const canStop = () => !changing() && !!capture()?.canStop;

  const change = async (
    kind: RecordingChangeKind,
    run: (callId: string) => Promise<CaptureStatus>
  ) => {
    const callId = options.callId();
    if (!callId || changing()) return false;
    const queryKey = key();
    setChanging(kind);
    try {
      queryClient.setQueryData(queryKey, await run(callId));
      return true;
    } catch {
      return false;
    } finally {
      setChanging(null);
      fireAndForget(
        queryClient.invalidateQueries({ queryKey }),
        'call-capture'
      );
    }
  };

  const start = () => {
    const current = capture();
    if (!current?.canStart || changing()) return Promise.resolve(false);
    return change('resume', (callId) =>
      startCallCapture(callId, {
        recording: current.recording !== 'unavailable',
        transcription: current.transcription !== 'unavailable',
      })
    );
  };
  const stop = () =>
    capture()?.canStop
      ? change('stop', stopCallCapture)
      : Promise.resolve(false);

  return {
    status,
    pending,
    /** May start capture for the first time or again after a stop. */
    canStart,
    canStop,
    canResume: () => status() === 'stopped' && canStart(),
    /** Whether audio goes to the transcription provider while it runs. */
    transcribes: () => capture()?.transcription !== 'unavailable',
    /** Whether the call's media is stored as a recording while it runs. */
    records: () => capture()?.recording !== 'unavailable',
    start,
    stop,
    resume: start,
  };
}
