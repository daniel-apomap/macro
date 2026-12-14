import { t } from '@app/lib/i18n';
import { Button, cn, Tooltip } from '@ui';
import { createEffect, createSignal, on, onCleanup, Show } from 'solid-js';
import type { CaptureDisplayStatus, CaptureMode } from '../core/capture-status';
import {
  type RecordedStatus,
  RecordingStatusLabel,
  recordingActionLabel,
  recordingStatusText,
} from './RecordingStatus';

/** How long "Recording resumed" shows before it reads "Recording" again. */
export const RECORDING_RESUMED_MS = 4000;

/**
 * The phone chip shows the same capture status as the desktop pill. For
 * the owner it also stops capture or resumes it once stopped.
 *
 * Every state draws the same element with the same box, so the chip never
 * moves or changes its frame as the recording stops and resumes: only its
 * dot and text change.
 */
export function RecordingIndicator(props: {
  status: CaptureDisplayStatus;
  mode?: CaptureMode;
  /** Given only to someone who may stop the recording: the chip asks to. */
  onStop?: () => void;
  /** Given only to someone who may resume it: the stopped chip asks to. */
  onResume?: () => void;
  /**
   * The owner's own stop or resume shows before the server said it
   * happened: the chip already says what it will be, and waits.
   */
  pending?: boolean;
  class?: string;
}) {
  const [resumed, setResumed] = createSignal(false);
  let timer: ReturnType<typeof setTimeout> | undefined;
  onCleanup(() => clearTimeout(timer));
  createEffect(
    on(
      () => [props.status, props.pending === true] as const,
      ([status, pending], previous) => {
        // Only the wait ended: the change it showed stands.
        if (previous && previous[0] === status) return;
        clearTimeout(timer);
        // A change the server refused goes back without a word.
        const refused = previous?.[1] === true && !pending;
        const justResumed =
          !refused && status === 'recording' && previous?.[0] === 'stopped';
        setResumed(justResumed);
        if (!justResumed) return;
        timer = setTimeout(() => setResumed(false), RECORDING_RESUMED_MS);
      }
    )
  );
  const recorded = (): RecordedStatus | undefined =>
    props.status === 'off' ? undefined : props.status;
  const owner = () => !!props.onStop || !!props.onResume;
  const description = (status: RecordedStatus) => {
    if (props.mode || status === 'unknown')
      return recordingStatusText(status, props.mode, resumed());
    return status === 'recording'
      ? t('calls.recordingDescription')
      : t('calls.recordingStoppedDescription');
  };
  const action = () => (props.status === 'stopped' ? 'resume' : 'stop');
  const actionLabel = () => recordingActionLabel(action(), props.mode);
  const actionName = (status: RecordedStatus) => {
    if (props.mode)
      return t('workspaceComms.captureAction', {
        status: description(status),
        action: actionLabel(),
      });
    return status === 'recording'
      ? t('calls.recordingStopAction')
      : t('calls.recordingResumeAction');
  };
  const run = () => {
    if (props.pending) return;
    if (action() === 'stop') props.onStop?.();
    else props.onResume?.();
  };
  return (
    <Show when={recorded()}>
      {(status) => (
        // An opaque backing the chip's own size: the owner's button face is
        // see-through in dark mode, and a tile's border or speaking ring
        // must never show through it.
        <div
          data-call-recording-backing
          class={cn('flex items-center rounded-full bg-panel', props.class)}
        >
          <Show
            when={owner()}
            fallback={
              <Tooltip label={description(status())}>
                <span
                  data-call-recording-indicator={props.status}
                  role="status"
                  aria-label={description(status())}
                  class="inline-flex items-center gap-1.5 rounded-full bg-surface-2 px-2.5 py-1 text-xs font-medium text-ink"
                >
                  <RecordingStatusLabel
                    status={status()}
                    mode={props.mode}
                    resumed={resumed()}
                  />
                </span>
              </Tooltip>
            }
          >
            <Button
              data-call-recording-indicator={props.status}
              variant="secondary"
              size="xs"
              tooltip={actionLabel()}
              aria-label={actionName(status())}
              aria-busy={props.pending}
              // Not `disabled`: the waiting chip keeps its full ink, with a
              // spinner for its dot, and only ignores presses.
              aria-disabled={props.pending}
              onClick={run}
            >
              <RecordingStatusLabel
                status={status()}
                mode={props.mode}
                resumed={resumed()}
                pending={props.pending}
              />
            </Button>
          </Show>
        </div>
      )}
    </Show>
  );
}
