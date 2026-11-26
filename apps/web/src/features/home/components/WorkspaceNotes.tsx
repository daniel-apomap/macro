import { ROUTER_BASE_CONCAT } from '@app/constants/routerBase';
import { ManageMeetingsDialog } from '@app/features/meetings/manage-meetings-dialog';
import { useUserId } from '@core/context/user';
import { fireAndForget } from '@core/util/fireAndForget';
import { useWorkspaceCapabilities } from '@queries/call/meetings';
import { createMemo, createSignal, For, Show } from 'solid-js';
import {
  useNewWorkspaceNote,
  useWorkspaceGrant,
  useWorkspaceNotes,
  workspaceNoteUrl,
} from '../queries/workspace-notes';

/** The private Home uses the same notes and editor as Drive. It doesn't
 * mount the hosted activity feed or prompt employees to connect cloud apps. */
export function WorkspaceNotes() {
  const [input, setInput] = createSignal('');
  const [term, setTerm] = createSignal('');
  const [title, setTitle] = createSignal('');
  const notes = useWorkspaceNotes(term);
  const capabilities = useWorkspaceCapabilities();
  const [managingMeetings, setManagingMeetings] = createSignal(false);
  const create = useNewWorkspaceNote();
  const user = useUserId();
  const grant = useWorkspaceGrant();
  const [editing, setEditing] = createSignal<string>();
  const [email, setEmail] = createSignal('');
  const [level, setLevel] = createSignal<'view' | 'edit' | null>('view');
  const rows = createMemo(
    () =>
      notes.data?.pages.flatMap((page) =>
        page.results.flatMap((row) => (row.type === 'document' ? [row] : []))
      ) ?? []
  );
  return (
    <main class="h-full overflow-y-auto px-5 py-8 text-ink touch:pt-(--mobile-content-inset-top)">
      <div class="mx-auto flex max-w-2xl flex-col gap-5">
        <h1 class="text-xl font-semibold">Workspace documents</h1>
        <Show when={capabilities.data?.meetings}>
          <div class="flex flex-wrap gap-2">
            <a
              class="self-start rounded border border-edge px-4 py-2 hover:bg-hover"
              href={`${ROUTER_BASE_CONCAT}meet/new`}
            >
              Start a video meeting
            </a>
            <button
              type="button"
              class="rounded border border-edge px-4 py-2 hover:bg-hover"
              onClick={() => setManagingMeetings(true)}
            >
              Manage meeting links
            </button>
          </div>
          <Show when={managingMeetings()}>
            <ManageMeetingsDialog onClose={() => setManagingMeetings(false)} />
          </Show>
        </Show>
        <form
          class="flex flex-wrap gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            create.mutate(title());
          }}
        >
          <input
            aria-label="New note title"
            placeholder="Untitled"
            value={title()}
            onInput={(e) => setTitle(e.currentTarget.value)}
            class="min-w-0 flex-1 rounded border border-edge bg-panel px-3 py-2"
          />
          <button
            disabled={create.isPending}
            class="rounded bg-accent px-4 py-2 text-panel"
            type="submit"
          >
            New note
          </button>
        </form>
        <Show when={create.isError}>
          <p role="alert">Could not create the note. Try again.</p>
        </Show>
        <form
          class="flex gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            setTerm(input().trim());
          }}
        >
          <input
            type="search"
            aria-label="Search workspace documents"
            placeholder="Search titles and text"
            value={input()}
            onInput={(e) => {
              setInput(e.currentTarget.value);
              if (!e.currentTarget.value) setTerm('');
            }}
            class="min-w-0 flex-1 rounded border border-edge bg-panel px-3 py-2"
          />
          <button class="rounded border border-edge px-3" type="submit">
            Search
          </button>
        </form>
        <Show when={notes.isPending}>
          <p role="status">Loading documents…</p>
        </Show>
        <Show when={notes.isError}>
          <button
            type="button"
            onClick={() => fireAndForget(notes.refetch(), 'workspace-notes')}
          >
            Could not load documents. Retry
          </button>
        </Show>
        <Show
          when={notes.isSuccess && !notes.hasNextPage && rows().length === 0}
        >
          <p>No matching documents.</p>
        </Show>
        <ul class="divide-y divide-edge">
          <For each={rows()}>
            {(row) => (
              <li>
                <div class="flex items-center">
                  <a
                    href={workspaceNoteUrl(row.id)}
                    class="block min-w-0 flex-1 rounded px-2 py-3 hover:bg-hover"
                  >
                    <span class="font-medium">{row.name || 'Untitled'}</span>
                    <span class="block truncate text-xs text-ink-muted">
                      {row.owner_id.replace(/^macro\|/, '')}
                    </span>
                  </a>
                  <Show when={row.owner_id === user()}>
                    <button
                      type="button"
                      class="rounded border border-edge px-3 py-1"
                      aria-expanded={editing() === row.id}
                      onClick={() => {
                        grant.reset();
                        setEmail('');
                        setLevel('view');
                        setEditing(editing() === row.id ? undefined : row.id);
                      }}
                    >
                      Manage access
                    </button>
                  </Show>
                </div>
                <Show when={editing() === row.id && row.owner_id === user()}>
                  <form
                    class="mb-3 flex flex-wrap items-center gap-2"
                    onSubmit={(event) => {
                      event.preventDefault();
                      grant.mutate({
                        id: row.id,
                        email: email(),
                        level: level(),
                      });
                    }}
                  >
                    <input
                      type="email"
                      required
                      aria-label="Member email"
                      placeholder="Member email"
                      value={email()}
                      onInput={(event) => {
                        grant.reset();
                        setEmail(event.currentTarget.value);
                      }}
                      class="min-w-0 flex-1 rounded border border-edge bg-panel px-2 py-1"
                    />
                    <select
                      aria-label="Document permission"
                      value={level() ?? 'remove'}
                      onChange={(event) => {
                        grant.reset();
                        const selection = event.currentTarget.value;
                        setLevel(
                          selection === 'edit'
                            ? 'edit'
                            : selection === 'view'
                              ? 'view'
                              : null
                        );
                      }}
                    >
                      <option value="view">Can view</option>
                      <option value="edit">Can edit</option>
                      <option value="remove">Remove access</option>
                    </select>
                    <button
                      type="submit"
                      disabled={grant.isPending}
                      class="rounded border border-edge px-2 py-1"
                    >
                      Apply
                    </button>
                    <Show when={grant.isError}>
                      <span role="alert">Could not change access.</span>
                    </Show>
                    <Show when={grant.isSuccess}>
                      <span role="status">Access updated.</span>
                    </Show>
                  </form>
                </Show>
              </li>
            )}
          </For>
        </ul>
        <Show when={notes.hasNextPage}>
          <button
            type="button"
            class="self-start rounded border border-edge px-3 py-2"
            disabled={notes.isFetchingNextPage}
            onClick={() =>
              fireAndForget(notes.fetchNextPage(), 'workspace-notes')
            }
          >
            More documents
          </button>
        </Show>
      </div>
    </main>
  );
}
