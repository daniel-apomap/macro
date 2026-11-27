import { usePending } from '@app/observability/flow';
import { fireAndForget } from '@core/util/fireAndForget';
import type { QueryAccount } from '@queries/auth/account-scope';
import { useQueryAccount } from '@queries/auth/use-query-account';
import { Button } from '@ui';
import { createSignal, For, Show } from 'solid-js';
import { workspaceNoteUrl } from '../queries/workspace-notes';
import {
  useDismissWorkspaceNotification,
  useWorkspaceNotifications,
} from '../queries/workspace-notifications';

export function WorkspaceNotifications() {
  const account = useQueryAccount();
  const [open, setOpen] = createSignal(false);

  return (
    <Show when={account()} keyed>
      {(scope) => (
        <section
          class="flex flex-col items-start gap-2"
          aria-label="Notifications"
        >
          <Button
            size="sm"
            variant="secondary"
            aria-expanded={open()}
            onClick={() => setOpen(!open())}
          >
            Notifications
          </Button>
          <Show when={open()}>
            <ShareNotifications account={scope} />
          </Show>
        </section>
      )}
    </Show>
  );
}

function ShareNotifications(props: { account: QueryAccount }) {
  const [before, setBefore] = createSignal<string>();
  const list = useWorkspaceNotifications(props.account, before);
  const dismiss = useDismissWorkspaceNotification(props.account);
  usePending('workspace.notifications', () => list.isLoading);

  // Don't display cached titles while access is being rechecked.
  const page = () =>
    list.isSuccess && list.isFetchedAfterMount && list.fetchStatus === 'idle'
      ? list.data
      : undefined;

  return (
    <>
      <div class="flex flex-wrap gap-2">
        <Button
          size="sm"
          variant="secondary"
          disabled={list.isFetching || dismiss.isPending}
          onClick={() =>
            fireAndForget(list.refetch(), 'workspace-notifications')
          }
        >
          Refresh notifications
        </Button>
        <Show when={before()}>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => setBefore(undefined)}
          >
            Newest
          </Button>
        </Show>
      </div>
      <Show when={list.isFetching}>
        <p role="status">Loading notifications…</p>
      </Show>
      <Show when={list.isError || list.isPaused}>
        <p role="status">Notifications could not be loaded.</p>
      </Show>
      <Show when={dismiss.isError}>
        <p role="alert">Could not dismiss the notification. Try again.</p>
      </Show>
      <Show when={page()}>
        {(data) => (
          <>
            <Show
              when={data().items.length > 0}
              fallback={<p>No notifications on this page.</p>}
            >
              <ul class="flex w-full flex-col divide-y divide-edge">
                <For each={data().items}>
                  {(row) => (
                    <li class="flex items-center justify-between gap-2 py-2">
                      <a
                        class="min-w-0 wrap-anywhere underline"
                        href={workspaceNoteUrl(row.documentId)}
                      >
                        Shared with you: {row.documentName}
                      </a>
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={dismiss.isPending}
                        onClick={() => dismiss.mutate(row.eventId)}
                      >
                        Dismiss
                      </Button>
                    </li>
                  )}
                </For>
              </ul>
            </Show>
            <Show when={data().nextCursor} keyed>
              {(cursor) => (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => setBefore(cursor)}
                >
                  Older notifications
                </Button>
              )}
            </Show>
          </>
        )}
      </Show>
    </>
  );
}
