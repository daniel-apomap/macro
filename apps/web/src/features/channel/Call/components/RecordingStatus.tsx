import { t } from '@app/lib/i18n';
import Question from '@icon/system/regular/question.svg';
import Subtitles from '@icon/system/regular/subtitles.svg';
import { cn } from '@ui';
import { Spinner } from '@ui/components/Spinner';
import { Match, Switch } from 'solid-js';
import type { CaptureDisplayStatus, CaptureMode } from '../core/capture-status';
import type { RecordingChangeKind } from '../primitives/create-call-recording';

export type RecordedStatus = Exclude<CaptureDisplayStatus, 'off'>;

export function recordingActionLabel(
  change: RecordingChangeKind,
  mode?: CaptureMode
) {
  if (mode === 'transcription')
    return change === 'stop'
      ? t('workspaceComms.stopTranscription')
      : t('workspaceComms.resumeTranscription');
  return change === 'stop'
    ? t('calls.stopRecording')
    : t('calls.resumeRecording');
}

export function recordingStatusText(
  status: RecordedStatus,
  mode?: CaptureMode,
  resumed = false
) {
  if (status === 'transcribing') return t('workspaceComms.transcribing');
  if (status === 'starting')
    return mode === 'transcription'
      ? t('workspaceComms.startingTranscription')
      : t('workspaceComms.startingRecording');
  if (status === 'unknown')
    return mode === 'transcription'
      ? t('workspaceComms.transcriptionUnknown')
      : t('workspaceComms.captureUnknown');
  if (status === 'stopped')
    return mode === 'transcription'
      ? t('workspaceComms.transcriptionStopped')
      : t('calls.recordingStopped');
  return resumed ? t('calls.recordingResumed') : t('calls.recording');
}

/**
 * The recording's dot: red while it records, grey while it is stopped, and
 * a spinner in its place while the owner's own stop or resume waits for the
 * server (`pending`). The spinner sits in a box the dot's size, so the chip
 * around it neither grows nor moves its text while it waits.
 */
export function RecordingStatusDot(props: {
  status: RecordedStatus;
  pending?: boolean;
  /** Placement and size only, such as the call bar's larger dot. */
  class?: string;
}) {
  return (
    <Switch
      fallback={
        <span
          aria-hidden="true"
          data-call-recording-dot
          class={cn(
            'size-2 shrink-0 rounded-full',
            props.status === 'recording' ? 'bg-failure' : 'bg-ink-disabled',
            props.class
          )}
        />
      }
    >
      <Match when={props.pending || props.status === 'starting'}>
        <span
          aria-hidden="true"
          data-call-recording-dot
          class={cn(
            'flex size-2 shrink-0 items-center justify-center',
            props.class
          )}
        >
          <Spinner size="sm" decorative class="size-3 shrink-0" />
        </span>
      </Match>
      <Match when={props.status === 'transcribing'}>
        <Subtitles aria-hidden="true" class="size-4 shrink-0" />
      </Match>
      <Match when={props.status === 'unknown'}>
        <Question aria-hidden="true" class="size-4 shrink-0" />
      </Match>
    </Switch>
  );
}

/**
 * The waiting room and phone chip share the call bar's status and mark.
 */
export function RecordingStatusLabel(props: {
  status: RecordedStatus;
  mode?: CaptureMode;
  /** It resumed a moment ago. */
  resumed: boolean;
  /** The owner's stop or resume waits for the server. */
  pending?: boolean;
}) {
  return (
    <>
      <RecordingStatusDot status={props.status} pending={props.pending} />
      {recordingStatusText(props.status, props.mode, props.resumed)}
    </>
  );
}
