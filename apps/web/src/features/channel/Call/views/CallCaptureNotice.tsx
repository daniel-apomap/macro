import { t } from '@app/lib/i18n';
import { useQueryAccount } from '@queries/auth/use-query-account';
import { useQuery } from '@tanstack/solid-query';
import { Show } from 'solid-js';
import {
  type RecordedStatus,
  RecordingStatusLabel,
  recordingStatusText,
} from '../components/RecordingStatus';
import { captureMode, captureRecordingStatus } from '../core/capture-status';
import { type CaptureTarget, captureQueryOptions } from '../queries/capture';

/**
 * The waiting room uses the same worker status as the in-call controls.
 * Do not promise that capture is off before the first status arrives.
 */
export function CallCaptureNotice(props: {
  invitation: { shareToken: string; member: boolean };
}) {
  const account = useQueryAccount();
  const target = (): CaptureTarget | undefined =>
    !props.invitation.member || account() ? props.invitation : undefined;
  const status = useQuery(() =>
    captureQueryOptions(
      [
        'private-call-capture',
        props.invitation.shareToken,
        props.invitation.member,
        account()?.userId,
        account()?.session,
      ],
      target()
    )
  );
  const capture = () => (status.isPending ? undefined : status.data);
  const mode = () => captureMode(capture());
  const recorded = (): RecordedStatus | undefined => {
    const recording = captureRecordingStatus(capture(), null, status.isError);
    return recording === 'off' ? undefined : recording;
  };
  const notice = () => {
    if (!capture()) return;
    if (!mode()) return t('workspaceComms.captureUnavailable');
    return mode() === 'transcription'
      ? t('workspaceComms.transcriptionNotice')
      : t('workspaceComms.captureNotice');
  };
  return (
    <Show
      when={recorded()}
      fallback={<p class="text-xs text-ink-muted">{notice()}</p>}
    >
      {(recorded) => (
        <span
          role="status"
          aria-label={recordingStatusText(recorded(), mode())}
          class="inline-flex items-center gap-1.5 self-start rounded-full bg-surface-2 px-2.5 py-1 text-xs font-medium text-ink"
        >
          <RecordingStatusLabel
            status={recorded()}
            mode={mode()}
            resumed={false}
          />
        </span>
      )}
    </Show>
  );
}
