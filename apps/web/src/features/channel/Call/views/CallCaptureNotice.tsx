import { t } from '@app/lib/i18n';
import { useQueryAccount } from '@queries/auth/use-query-account';
import { useQuery } from '@tanstack/solid-query';
import { Show } from 'solid-js';
import {
  type RecordedStatus,
  RecordingStatusLabel,
} from '../components/RecordingStatus';
import { captureRecordingStatus } from '../primitives/create-call-capture';
import { type CaptureTarget, captureQueryOptions } from '../queries/capture';

/**
 * Before joining a self-hosted call: the recording chip when the call is
 * already recorded, otherwise one line saying nothing is recorded until
 * someone in the call starts it. Inside the call, the control bar's pill
 * and record button take over.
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
  const recorded = (): RecordedStatus | undefined => {
    const recording = captureRecordingStatus(status.data);
    return recording === 'off' ? undefined : recording;
  };
  return (
    <Show
      when={recorded()}
      fallback={
        <p class="text-xs text-ink-muted">
          {t('workspaceComms.captureNotice')}
        </p>
      }
    >
      {(recorded) => (
        <span
          role="status"
          aria-label={
            recorded() === 'recording'
              ? t('calls.recordingDescription')
              : t('calls.recordingStoppedDescription')
          }
          class="inline-flex items-center gap-1.5 self-start rounded-full bg-surface-2 px-2.5 py-1 text-xs font-medium text-ink"
        >
          <RecordingStatusLabel status={recorded()} resumed={false} />
        </span>
      )}
    </Show>
  );
}
