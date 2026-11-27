import { ROUTER_BASE_CONCAT } from '@app/constants/routerBase';
import { ManageMeetingsDialog } from '@app/features/meetings/manage-meetings-dialog';
import { usePending } from '@app/observability/flow';
import { useUserId } from '@core/context/user';
import { fireAndForget } from '@core/util/fireAndForget';
import { HighlightRender } from '@core/util/searchHighlight';
import type { QueryAccount } from '@queries/auth/account-scope';
import { useQueryAccount } from '@queries/auth/use-query-account';
import { useWorkspaceCapabilities } from '@queries/call/meetings';
import { queryReadyGate } from '@queries/gate';
import { batch, createMemo, createSignal, For, Show } from 'solid-js';
import {
  useNewWorkspaceFolder,
  useNewWorkspaceNote,
  useWorkspaceFolders,
  useWorkspaceGrant,
  useWorkspaceNotes,
  workspaceNoteUrl,
} from '../queries/workspace-notes';
import { WorkspaceConversations } from './WorkspaceConversations';
import { WorkspaceFiles } from './WorkspaceFiles';
import {
  WorkspaceBulkMove,
  WorkspaceFolderActions,
  WorkspaceNoteMove,
  WorkspaceTrash,
} from './WorkspaceFiling';
import { WorkspaceInference } from './WorkspaceInference';
import { WorkspaceNotifications } from './WorkspaceNotifications';
import { WorkspaceSavedViews } from './WorkspaceSavedViews';
import { WorkspaceSearchExtras } from './WorkspaceSearchExtras';
import { WorkspaceTaskBoard } from './WorkspaceTaskBoard';
import { WorkspaceTaskStatus } from './WorkspaceTaskStatus';

/** The private Home uses the same notes and editor as Drive. It doesn't
 * mount the hosted activity feed or prompt employees to connect cloud apps. */
export function WorkspaceNotes() {
  const account = useQueryAccount();
  return (
    <Show when={account()} keyed>
      {(scope) => <WorkspaceNotesContent account={scope} />}
    </Show>
  );
}

function WorkspaceNotesContent(props: { account: QueryAccount }) {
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
  const account = useQueryAccount();
  usePending('workspace.folders', () => folders.isLoading);
  usePending('workspace.search', () => !!term() && notes.isLoading);
  usePending('workspace.documents', () => notes.isLoading);
  const folderRows = createMemo(() =>
    queryReadyGate(folders)
      ? folders.data.pages.flatMap((page) =>
          page.results.flatMap((row) => (row.type === 'project' ? [row] : []))
        )
      : []
  );
  const capabilities = useWorkspaceCapabilities();
  const workspace = () =>
    capabilities.isPending ? undefined : capabilities.data;
  const [managingMeetings, setManagingMeetings] = createSignal(false);
  const create = useNewWorkspaceNote();
  const user = useUserId();
  const selected = createMemo(() =>
    folderRows().find((row) => row.id === folder())
  );
  const refreshingSearch = () => !!term() && notes.isRefetching;
  const searchRows = createMemo(() => {
    // A failed recheck is not proof that any previously read hit is visible.
    if (
      !account() ||
      notes.isPending ||
      (term() && (!notes.isSuccess || refreshingSearch()))
    ) {
      return [];
    }
    return queryReadyGate(notes)
      ? notes.data.pages.flatMap((page) => page.results)
      : [];
  });
  const rows = createMemo(() =>
    searchRows().filter((row) => row.type === 'document')
  );
  const extraRows = createMemo(() =>
    searchRows().filter(
      (row) =>
        row.type === 'project' ||
        row.type === 'channel' ||
        row.type === 'channelMessage'
    )
  );
  function openFolderFromSearch(id: string) {
    setFolder(id);
    setInput('');
    setTerm('');
  }
  return (
    <main class="h-full overflow-y-auto px-5 py-8 text-ink touch:pt-(--mobile-content-inset-top)">
      <div class="mx-auto flex max-w-2xl flex-col gap-5">
        <h1 class="text-xl font-semibold">Workspace documents</h1>
        <WorkspaceNotifications />
        <Show
          when={workspace()?.inference || workspace()?.externalInferenceHost}
        >
          <WorkspaceInference
            local={workspace()?.inference === true}
            externalHost={workspace()?.externalInferenceHost}
          />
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
        <Show when={workspace()?.meetings}>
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
              onChange={(e) => setFolder(e.currentTarget.value || undefined)}
            >
              <option value="" selected={!folder()}>
                All accessible notes
              </option>
              <Show when={folder() && !selected()}>
                <option value={folder()} selected>
                  Selected folder (not listed)
                </option>
              </Show>
              <For each={folderRows()}>
                {(row) => (
                  <option value={row.id} selected={row.id === folder()}>
                    {row.name}
                  </option>
                )}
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
        <WorkspaceFiles folder={folder()} />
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
            const next = input().trim();
            if (next && next === term()) {
              fireAndForget(notes.refetch(), 'workspace-search');
            } else {
              setTerm(next);
            }
          }}
        >
          <input
            type="search"
            aria-label="Search workspace documents"
            placeholder={
              folder() || board()
                ? 'Search titles and text'
                : 'Search notes, folders and messages'
            }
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
        <WorkspaceSavedViews
          account={props.account}
          filters={{ text: term(), folderId: folder() }}
          onOpen={({ text, folderId }) =>
            batch(() => {
              setFolder(folderId);
              setInput(text);
              setTerm(text);
            })
          }
        />
        <Show when={notes.isPending || refreshingSearch()}>
          <p role="status">
            {term() ? 'Searching workspace…' : 'Loading documents…'}
          </p>
        </Show>
        <Show when={notes.isError}>
          <button
            type="button"
            onClick={() => fireAndForget(notes.refetch(), 'workspace-notes')}
          >
            {term()
              ? 'Could not search the workspace. Retry'
              : 'Could not load documents. Retry'}
          </button>
        </Show>
        <Show
          when={
            notes.isSuccess &&
            !refreshingSearch() &&
            !notes.hasNextPage &&
            searchRows().length === 0
          }
        >
          <p>{term() ? 'No matching results.' : 'No matching documents.'}</p>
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
                      <Show
                        when={
                          row.document_search_results[0]?.highlight.content?.[0]
                        }
                        keyed
                      >
                        {(snippet) => (
                          <span class="block break-words text-sm text-ink-muted">
                            <HighlightRender text={snippet} />
                          </span>
                        )}
                      </Show>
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
        <Show when={term() && extraRows().length > 0}>
          <WorkspaceSearchExtras
            rows={extraRows()}
            onOpenFolder={openFolderFromSearch}
          />
        </Show>
        <Show when={notes.hasNextPage}>
          <button
            type="button"
            class="self-start rounded border border-edge px-3 py-2"
            disabled={notes.isFetching}
            onClick={() =>
              fireAndForget(notes.fetchNextPage(), 'workspace-notes')
            }
          >
            {term() ? 'More results' : 'More documents'}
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
