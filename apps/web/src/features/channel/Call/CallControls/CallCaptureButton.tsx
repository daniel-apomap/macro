import { t } from '@app/lib/i18n';
import Record from '@icon/system/regular/record.svg';
import Stop from '@icon/system/regular/stop.svg';
import { Button } from '@ui';
import { Spinner } from '@ui/components/Spinner';
import { Show } from 'solid-js';
import type {
  CallRecordingStatus,
  RecordingChangeKind,
} from '../primitives/create-call-recording';

/**
 * The control bar's record toggle, shown only to someone who may start or
 * stop the call's capture. It starts off; pressing it asks before starting
 * and before stopping. Everyone else sees only the recording pill.
 */
export function CallCaptureButton(props: {
  status: CallRecordingStatus;
  pending: RecordingChangeKind | null;
  canStart: boolean;
  canStop: boolean;
  compact?: boolean;
  onStart: () => void;
  onStop: () => void;
}) {
  const recording = () => props.status === 'recording';
  const label = () =>
    recording() ? t('calls.stopRecording') : t('workspaceComms.startRecording');
  const iconClass = () => (props.compact ? 'size-3.5' : 'size-5');
  return (
    <Show when={props.canStart || props.canStop || props.pending}>
      <Button
        data-call-capture-toggle={props.status}
        // Pressed like the bar's other toggles; red stays with Leave.
        variant={recording() ? 'accent' : 'secondary'}
        size={props.compact ? 'icon-md' : 'icon-lg'}
        aria-label={label()}
        aria-pressed={recording()}
        aria-busy={props.pending !== null}
        // Not `disabled` while a change waits: the spinner replaces the icon.
        aria-disabled={props.pending === 'stop'}
        tooltip={{ content: label(), placement: 'top' }}
        onClick={() => {
          if (props.pending === 'stop') return;
          if (recording() ? props.canStop : props.canStart) {
            (recording() ? props.onStop : props.onStart)();
          }
        }}
      >
        <Show
          when={props.pending === null}
          fallback={<Spinner size="sm" decorative class={iconClass()} />}
        >
          <Show when={recording()} fallback={<Record class={iconClass()} />}>
            <Stop class={iconClass()} />
          </Show>
        </Show>
      </Button>
    </Show>
  );
}
