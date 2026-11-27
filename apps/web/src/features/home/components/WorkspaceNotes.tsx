import { ROUTER_BASE_CONCAT } from '@app/constants/routerBase';
import { ManageMeetingsDialog } from '@app/features/meetings/manage-meetings-dialog';
import { usePending } from '@app/observability/flow';
import { useUserId } from '@core/context/user';
import { fireAndForget } from '@core/util/fireAndForget';
import { useWorkspaceCapabilities } from '@queries/call/meetings';
import { createEffect, createMemo, createSignal, For, Show } from 'solid-js';
import {
  useNewWorkspaceFolder,
  useNewWorkspaceNote,
  useWorkspaceFolders,
  useWorkspaceGrant,
  useWorkspaceNotes,
  workspaceNoteUrl,
} from '../queries/workspace-notes';
import { WorkspaceConversations } from './WorkspaceConversations';
import {
  WorkspaceBulkMove,
  WorkspaceFolderActions,
  WorkspaceNoteMove,
  WorkspaceTrash,
} from './WorkspaceFiling';
import { WorkspaceInference } from './WorkspaceInference';
import { WorkspaceTaskBoard } from './WorkspaceTaskBoard';
import { WorkspaceTaskStatus } from './WorkspaceTaskStatus';

/** The private Home uses the same notes and editor as Drive. It doesn't
 * mount the hosted activity feed or prompt employees to connect cloud apps. */
export function WorkspaceNotes() {
  const [input, setInput] = createSignal('');
  const [term, setTerm] = createSignal('');
  const [title, setTitle] = createSignal('');
  const [folder, setFolder] = createSignal<string>();
  const [folderName, setFolderName] = createSignal('');
  const [showTrash, setShowTrash] = createSignal(false);
  const [bulk, setBulk] = createSignal(false);
  const [showMessages, setShowMessages] = createSignal(false);
  const folders = useWorkspaceFolders();
  const createFolder = useNewWorkspaceFolder();
  const [board, setBoard] = createSignal(false);
  const notes = useWorkspaceNotes(term, folder, board);
  usePending('workspace.folders', () => folders.isLoading);
  const folderRows = createMemo(
    () =>
      folders.data?.pages.flatMap((page) =>
        page.results.flatMap((row) => (row.type === 'project' ? [row] : []))
      ) ?? []
  );
  const capabilities = useWorkspaceCapabilities();
  const [managingMeetings, setManagingMeetings] = createSignal(false);
  const create = useNewWorkspaceNote();
  const user = useUserId();
  const selected = createMemo(() =>
    folderRows().find((row) => row.id === folder())
  );
  createEffect(() => {
    if (folder() && folders.isSuccess && !folders.hasNextPage && !selected())
      setFolder(undefined);
  });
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
        <Show when={capabilities.data?.inference && user()} keyed>
          {(_user) => <WorkspaceInference />}
        </Show>
        <button
          type="button"
          class="self-start rounded border border-edge px-3 py-1"
          aria-expanded={showMessages()}
          onClick={() => setShowMessages(!showMessages())}
        >
          Employee messages
        </button>
        <Show when={showMessages() && user()} keyed>
          {(_user) => <WorkspaceConversations />}
        </Show>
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
        <section class="flex flex-col gap-2" aria-label="Folders">
          <label class="flex flex-wrap items-center gap-2">
            Folder
            <select
              class="min-w-0 max-w-full rounded border border-edge bg-panel px-2 py-1"
              aria-label="Workspace folder"
              value={folder() ?? ''}
              onChange={(e) => setFolder(e.currentTarget.value || undefined)}
            >
              <option value="">All accessible notes</option>
              <For each={folderRows()}>
                {(row) => <option value={row.id}>{row.name}</option>}
              </For>
            </select>
          </label>
          <Show when={folders.isError}>
            <button
              type="button"
              onClick={() =>
                fireAndForget(folders.refetch(), 'workspace-folders')
              }
            >
              Could not load folders. Retry
            </button>
          </Show>
          <Show when={folders.hasNextPage}>
            <button
              type="button"
              disabled={folders.isFetchingNextPage}
              onClick={() =>
                fireAndForget(folders.fetchNextPage(), 'workspace-folders')
              }
            >
              More folders
            </button>
          </Show>
          <Show when={selected()?.owner_id === user() && selected()} keyed>
            {(row) => (
              <>
                <WorkspaceShare id={row.id} type="project" />
                <WorkspaceFolderActions
                  id={row.id}
                  name={row.name}
                  onTrash={() => setFolder(undefined)}
                />
              </>
            )}
          </Show>
          <form
            class="flex flex-wrap gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              createFolder.mutate(
                { name: folderName().trim(), projectParentId: folder() },
                { onSuccess: () => setFolderName('') }
              );
            }}
          >
            <input
              class="min-w-0 flex-1 rounded border border-edge bg-panel px-3 py-2"
              required
              aria-label="New folder name"
              placeholder="Folder name"
              value={folderName()}
              onInput={(e) => setFolderName(e.currentTarget.value)}
            />
            <button
              class="rounded border border-edge px-3 py-1"
              disabled={createFolder.isPending || !folderName().trim()}
              type="submit"
            >
              New folder
            </button>
          </form>
          <Show when={createFolder.isError}>
            <p role="alert">
              Could not create the folder. Check your edit access.
            </p>
          </Show>
          <button
            type="button"
            class="self-start text-sm"
            aria-expanded={showTrash()}
            onClick={() => setShowTrash(!showTrash())}
          >
            Folder trash
          </button>
          <Show when={showTrash()}>
            <WorkspaceTrash />
          </Show>
        </section>
        <form
          class="flex flex-wrap gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            create.mutate({ title: title(), folder: folder() });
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
          <button
            class="rounded border border-edge px-3 py-1"
            type="button"
            disabled={create.isPending}
            onClick={() =>
              create.mutate({ title: title(), folder: folder(), task: true })
            }
          >
            New task
          </button>
          <button
            class="rounded border border-edge px-3 py-1"
            type="button"
            disabled={create.isPending}
            onClick={() =>
              create.mutate({
                title: title(),
                folder: folder(),
                task: true,
                shareWithTeam: true,
              })
            }
          >
            New task shared with my team
          </button>
        </form>
        <label class="flex flex-wrap items-center gap-2">
          Import Markdown
          <input
            type="file"
            accept=".md,.markdown"
            disabled={create.isPending}
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = '';
              if (file) create.mutate({ file, folder: folder() });
            }}
          />
        </label>
        <Show when={create.isError}>
          <p role="alert">
            {create.error?.message || 'Could not create the note. Try again.'}
          </p>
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
        <button
          type="button"
          class="self-start text-sm"
          aria-expanded={bulk()}
          onClick={() => setBulk(!bulk())}
        >
          File multiple documents
        </button>
        <Show when={bulk() && user()} keyed>
          {(owner) => (
            <WorkspaceBulkMove
              notes={rows().filter((row) => row.owner_id === owner)}
              folders={folderRows()}
            />
          )}
        </Show>
        <button
          type="button"
          aria-pressed={board()}
          class="self-start rounded border border-edge px-3 py-1"
          onClick={() => setBoard(!board())}
        >
          Task board
        </button>
        <Show when={board()}>
          <WorkspaceTaskBoard tasks={rows()} user={user()} />
        </Show>
        <Show when={!board()}>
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
                      <Show when={row.sub_type === 'task'}>
                        <span class="ml-2 text-xs text-ink-muted">Task</span>
                      </Show>
                      <span class="block truncate text-xs text-ink-muted">
                        {row.owner_id.replace(/^macro\|/, '')}
                      </span>
                    </a>
                    <Show when={row.owner_id === user()}>
                      <WorkspaceShare id={row.id} type="document" />
                      <WorkspaceNoteMove
                        id={row.id}
                        current={row.metadata?.project_id}
                        folders={folderRows()}
                      />
                    </Show>
                    <Show when={row.sub_type === 'task'}>
                      <WorkspaceTaskStatus
                        id={row.id}
                        owner={row.owner_id === user()}
                      />
                    </Show>
                  </div>
                </li>
              )}
            </For>
          </ul>
        </Show>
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

function WorkspaceShare(props: { id: string; type: 'project' | 'document' }) {
  const grant = useWorkspaceGrant();
  const [open, setOpen] = createSignal(false);
  const [email, setEmail] = createSignal('');
  const [level, setLevel] = createSignal<'view' | 'edit' | null>('view');
  return (
    <div>
      <button
        type="button"
        class="rounded border border-edge px-3 py-1"
        aria-expanded={open()}
        onClick={() => {
          grant.reset();
          setEmail('');
          setLevel('view');
          setOpen(!open());
        }}
      >
        {props.type === 'project' ? 'Manage folder access' : 'Manage access'}
      </button>
      <Show when={open()}>
        <form
          class="mb-3 flex flex-wrap items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            grant.mutate({
              id: props.id,
              type: props.type,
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
            aria-label={
              props.type === 'project'
                ? 'Folder permission'
                : 'Document permission'
            }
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
    </div>
  );
}
