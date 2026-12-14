import { fireAndForget } from '@core/util/fireAndForget';
import { useQueryAccount } from '@queries/auth/use-query-account';
import { queryClient } from '@queries/client';
import { useQuery } from '@tanstack/solid-query';
import { type Accessor, createMemo, createSignal } from 'solid-js';
import { captureControls } from '../core/capture-status';
import {
  type CaptureStatus,
  type CaptureTarget,
  captureQueryOptions,
  startCallCapture,
  stopCallCapture,
} from '../queries/capture';
import type { RecordingChangeKind } from './create-call-recording';

/**
 * A self-hosted call's organizer capture in the shape of the owner recording
 * that the call's pill, phone chip, More menu items and confirm dialogs read.
 * Every participant, guests included, polls the same worker status. Only a
 * local request blocks controls: the server can allow Stop even while a worker
 * is starting or its status is unknown.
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
    const data = query.isPending ? undefined : query.data;
    return callId && data?.callId === callId ? data : undefined;
  };
  const [changing, setChanging] = createSignal<RecordingChangeKind | null>(
    null
  );

  const controls = createMemo(() =>
    captureControls(capture(), changing(), query.isError)
  );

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
    const { mode, canStart } = controls();
    if (!canStart) return Promise.resolve(false);
    return change('resume', (callId) =>
      startCallCapture(callId, {
        recording: mode !== 'transcription',
        transcription: mode !== 'recording',
      })
    );
  };
  const stop = () =>
    controls().canStop
      ? change('stop', stopCallCapture)
      : Promise.resolve(false);

  return {
    status: () => controls().status,
    pending: changing,
    /** May start capture for the first time or again after a stop. */
    canStart: () => controls().canStart,
    canStop: () => controls().canStop,
    canResume: () => controls().canResume,
    mode: () => controls().mode,
    start,
    stop,
    resume: start,
  };
}
