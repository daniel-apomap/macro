import { t } from '@app/lib/i18n';
import Record from '@icon/system/regular/record.svg';
import Stop from '@icon/system/regular/stop.svg';
import Subtitles from '@icon/system/regular/subtitles.svg';
import { Button } from '@ui';
import { Spinner } from '@ui/components/Spinner';
import { Match, Show, Switch } from 'solid-js';
import {
  recordingActionLabel,
  recordingStatusText,
} from '../components/RecordingStatus';
import type { CaptureDisplayStatus, CaptureMode } from '../core/capture-status';
import type { RecordingChangeKind } from '../primitives/create-call-recording';

/**
 * The control bar's record toggle, shown only to someone who may start or
 * stop the call's capture. It starts off; pressing it asks before starting
 * and before stopping. Everyone else sees only the recording pill.
 */
export function CallCaptureButton(props: {
  status: CaptureDisplayStatus;
  mode?: CaptureMode;
  pending: RecordingChangeKind | null;
  canStart: boolean;
  canStop: boolean;
  compact?: boolean;
  onStart: () => void;
  onStop: () => void;
}) {
  const active = () =>
    props.status === 'recording' || props.status === 'transcribing';
  const label = () => {
    if (props.pending === 'resume')
      return recordingStatusText('starting', props.mode);
    if (props.canStop || props.pending === 'stop')
      return recordingActionLabel('stop', props.mode);
    return props.mode === 'transcription'
      ? t('workspaceComms.startTranscription')
      : t('workspaceComms.startRecording');
  };
  const iconClass = () => (props.compact ? 'size-3.5' : 'size-5');
  return (
    <Show when={props.canStart || props.canStop || props.pending}>
      <Button
        data-call-capture-toggle={props.status}
        // Pressed like the bar's other toggles; red stays with Leave.
        variant={active() ? 'accent' : 'secondary'}
        size={props.compact ? 'icon-md' : 'icon-lg'}
        aria-label={label()}
        aria-pressed={active()}
        aria-busy={props.pending !== null}
        // Not `disabled` while a change waits: the spinner replaces the icon.
        aria-disabled={props.pending !== null}
        tooltip={{ content: label(), placement: 'top' }}
        onClick={() => {
          if (props.pending) return;
          if (props.canStop) props.onStop();
          else if (props.canStart) props.onStart();
        }}
      >
        <Switch fallback={<Record class={iconClass()} />}>
          <Match when={props.pending}>
            <Spinner size="sm" decorative class={iconClass()} />
          </Match>
          <Match when={props.canStop}>
            <Stop class={iconClass()} />
          </Match>
          <Match when={props.mode === 'transcription'}>
            <Subtitles class={iconClass()} />
          </Match>
        </Switch>
      </Button>
    </Show>
  );
}
