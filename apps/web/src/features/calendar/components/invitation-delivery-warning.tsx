import { t } from '@app/lib/i18n';
import { toast } from '@core/component/Toast/Toast';
import {
  useCalDavDeliveryFailuresQuery,
  useRetryCalDavDeliveryMutation,
} from '@queries/calendar/caldav';
import { Button } from '@ui';
import { createMemo, Show } from 'solid-js';

/**
 * Self-hosted CalDAV: says when calendar mail about this event (invitations,
 * cancellations, replies) could not be delivered, and queues it again on
 * request. Mount it only in the self-hosted calendar build.
 */
export function InvitationDeliveryWarning(props: { icalUid: string }) {
  const failures = useCalDavDeliveryFailuresQuery();
  const retry = useRetryCalDavDeliveryMutation();
  const failed = createMemo(() =>
    failures.isSuccess
      ? failures.data.filter((failure) => failure.icalUid === props.icalUid)
      : []
  );
  const retryAll = () => {
    for (const failure of failed()) {
      retry.mutate(failure, {
        onError: () => toast.failure(t('calendar.invitationRetryFailed')),
      });
    }
  };

  return (
    <Show when={failed().length > 0}>
      <div
        role="alert"
        class="col-span-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-warning/40 bg-warning-bg px-3 py-2 text-xs text-warning-ink"
      >
        <span>{t('calendar.invitationDeliveryFailed')}</span>
        <Button
          variant="secondary"
          size="sm"
          loading={retry.isPending}
          onClick={retryAll}
        >
          {t('calendar.retry')}
        </Button>
      </div>
    </Show>
  );
}
