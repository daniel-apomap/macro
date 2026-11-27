import { usePending } from '@app/observability/flow';
import { EntityConversation } from '@core/messages/EntityConversation';
import { fireAndForget } from '@core/util/fireAndForget';
import { createSignal, For, Show } from 'solid-js';
import {
  useOpenWorkspaceConversation,
  useWorkspaceConversations,
} from '../queries/workspace-conversations';

export function WorkspaceConversations() {
  const [recipients, setRecipients] = createSignal('');
  const [channel, setChannel] = createSignal<string>();
  const list = useWorkspaceConversations();
  usePending('workspace.conversations', () => list.isLoading);
  const start = useOpenWorkspaceConversation();
  return (
    <section aria-label="Workspace messages" class="flex flex-col gap-2">
      <form
        class="flex flex-wrap gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          start.mutate(recipients(), {
            onSuccess: (id) => {
              setChannel(id);
              setRecipients('');
            },
          });
        }}
      >
        <label>
          Message employees
          <input
            required
            type="email"
            multiple
            class="rounded border border-edge bg-panel px-2 py-1"
            placeholder="Email addresses, separated by commas"
            value={recipients()}
            onInput={(e) => setRecipients(e.currentTarget.value)}
          />
        </label>
        <button type="submit" disabled={start.isPending}>
          Open conversation
        </button>
      </form>
      <Show when={start.isError}>
        <p role="alert">
          Could not open the conversation. Check the recipients.
        </p>
      </Show>
      <div class="flex flex-wrap gap-2">
        <For each={list.data?.pages.flat()}>
          {(row) => (
            <button
              class="rounded border border-edge px-2 py-1"
              type="button"
              aria-pressed={channel() === row.id}
              onClick={() => setChannel(row.id)}
            >
              {row.name ||
                row.members
                  .map((id) => id.replace(/^macro\|/, ''))
                  .join(', ') ||
                'Private channel'}
            </button>
          )}
        </For>
        <Show when={list.hasNextPage}>
          <button
            type="button"
            disabled={list.isFetchingNextPage}
            onClick={() =>
              fireAndForget(list.fetchNextPage(), 'workspace-conversations')
            }
          >
            More conversations
          </button>
        </Show>
        <button
          type="button"
          disabled={list.isFetching}
          onClick={() =>
            fireAndForget(list.refetch(), 'workspace-conversations')
          }
        >
          Refresh conversations
        </button>
      </div>
      <Show when={list.isError}>
        <p role="alert">Could not load conversations.</p>
      </Show>
      <Show when={channel()} keyed>
        {(id) => (
          <EntityConversation parent={{ type: 'channel', id }} canWrite />
        )}
      </Show>
    </section>
  );
}
