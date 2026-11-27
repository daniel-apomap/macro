import { usePending } from '@app/observability/flow';
import { fireAndForget } from '@core/util/fireAndForget';
import { createSignal, For, Show } from 'solid-js';
import { useWorkspaceExport } from '../queries/workspace-export';
import {
  useMoveWorkspaceNotes,
  useWorkspaceFiling,
  useWorkspaceFolders,
} from '../queries/workspace-notes';

export function WorkspaceBulkMove(props: {
  notes: ReadonlyArray<{ id: string; name?: string | null }>;
  folders: ReadonlyArray<{ id: string; name: string }>;
}) {
  const mutation = useMoveWorkspaceNotes();
  const archive = useWorkspaceExport();
  const [selected, setSelected] = createSignal<string[]>([]);
  const [target, setTarget] = createSignal('');
  const [report, setReport] = createSignal('');
  return (
    <form
      class="flex flex-col items-start gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        const ids = selected().filter((id) =>
          props.notes.some((row) => row.id === id)
        );
        mutation.mutate(
          { ids, folder: target() },
          {
            onSuccess: (failed) => {
              setSelected(failed);
              setReport(
                `Moved ${ids.length - failed.length} of ${ids.length} documents.${failed.length ? ' Check access before retrying the remaining selection.' : ''}`
              );
            },
          }
        );
      }}
    >
      <fieldset disabled={mutation.isPending || archive.isPending}>
        <legend>Select up to 40 of your documents</legend>
        <div class="max-h-48 overflow-auto">
          <For each={props.notes}>
            {(row) => (
              <label class="flex gap-2">
                <input
                  type="checkbox"
                  checked={selected().includes(row.id)}
                  disabled={
                    !selected().includes(row.id) && selected().length >= 40
                  }
                  onChange={(e) =>
                    setSelected(
                      e.currentTarget.checked
                        ? [...selected(), row.id]
                        : selected().filter((id) => id !== row.id)
                    )
                  }
                />
                {row.name || 'Untitled'}
              </label>
            )}
          </For>
        </div>
        <select
          aria-label="Move selected documents to"
          value={target()}
          onChange={(e) => setTarget(e.currentTarget.value)}
        >
          <option value="">Workspace root</option>
          <For each={props.folders}>
            {(row) => <option value={row.id}>{row.name}</option>}
          </For>
        </select>
        <p class="text-xs text-ink-muted">
          Documents inherit access from their new folder. Direct shares stay in
          place.
        </p>
        <button
          type="submit"
          disabled={
            !selected().some((id) => props.notes.some((row) => row.id === id))
          }
        >
          Move selected documents
        </button>
        <button
          type="button"
          disabled={
            !selected().some((id) => props.notes.some((row) => row.id === id))
          }
          onClick={() =>
            archive.mutate(
              props.notes
                .filter((row) => selected().includes(row.id))
                .map((row) => ({ id: row.id, name: row.name })),
              {
                onSuccess: (saved) =>
                  setReport(
                    saved
                      ? 'Markdown archive downloaded.'
                      : 'Archive not saved.'
                  ),
              }
            )
          }
        >
          Export selected Markdown
        </button>
        <p class="text-xs text-ink-muted">
          The ZIP contains Markdown text. It does not contain attachments,
          comments or history.
        </p>
      </fieldset>
      <Show when={archive.isError}>
        <p role="alert">
          No archive was saved. Check access and try fewer documents.
        </p>
      </Show>
      <Show when={report()}>
        <p role="status">{report()}</p>
      </Show>
      <Show when={mutation.isError}>
        <p role="alert">
          Could not finish the move. Refresh the list before retrying.
        </p>
      </Show>
    </form>
  );
}

export function WorkspaceFolderActions(props: {
  id: string;
  name: string;
  onTrash: () => void;
}) {
  const [name, setName] = createSignal(props.name);
  const [confirming, setConfirming] = createSignal(false);
  const mutation = useWorkspaceFiling();
  return (
    <div class="flex flex-col items-start gap-2">
      <form
        class="flex flex-wrap gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          mutation.mutate({
            action: 'rename',
            id: props.id,
            name: name().trim(),
          });
        }}
      >
        <input
          class="rounded border border-edge bg-panel px-2"
          aria-label="Folder name"
          value={name()}
          onInput={(e) => setName(e.currentTarget.value)}
          required
        />
        <button
          disabled={!name().trim() || mutation.isPending}
          type="submit"
          class="rounded border border-edge px-3 py-1"
        >
          Rename folder
        </button>
      </form>
      <Show
        when={confirming()}
        fallback={
          <button
            class="text-sm"
            type="button"
            onClick={() => setConfirming(true)}
          >
            Trash folder
          </button>
        }
      >
        <p>Move this folder, its notes and its subfolders to Trash?</p>
        <div class="flex gap-3">
          <button
            disabled={mutation.isPending}
            type="button"
            onClick={() =>
              mutation.mutate(
                { action: 'trash', id: props.id },
                { onSuccess: props.onTrash }
              )
            }
          >
            Move to Trash
          </button>
          <button type="button" onClick={() => setConfirming(false)}>
            Cancel
          </button>
        </div>
      </Show>
      <Show when={mutation.isError}>
        <p role="alert">Could not update the folder.</p>
      </Show>
    </div>
  );
}

export function WorkspaceTrash() {
  const trash = useWorkspaceFolders(true);
  usePending('workspace.trash', () => trash.isLoading);
  const restore = useWorkspaceFiling();
  return (
    <section aria-label="Folder trash" class="rounded border border-edge p-3">
      <Show when={trash.isError}>
        <button
          type="button"
          onClick={() => fireAndForget(trash.refetch(), 'workspace-trash')}
        >
          Retry loading Trash
        </button>
      </Show>
      <Show when={trash.isPending}>
        <p role="status">Loading Trash…</p>
      </Show>
      <For
        each={trash.data?.pages.flatMap((page) =>
          page.results.flatMap((r) => (r.type === 'project' ? [r] : []))
        )}
        fallback={
          <Show when={trash.isSuccess && !trash.hasNextPage}>
            No folders in Trash.
          </Show>
        }
      >
        {(row) => (
          <div class="flex justify-between gap-2">
            <span>{row.name}</span>
            <button
              type="button"
              disabled={restore.isPending}
              onClick={() => restore.mutate({ action: 'restore', id: row.id })}
            >
              Restore folder
            </button>
          </div>
        )}
      </For>
      <Show when={trash.hasNextPage}>
        <button
          type="button"
          disabled={trash.isFetchingNextPage}
          onClick={() =>
            fireAndForget(trash.fetchNextPage(), 'workspace-trash')
          }
        >
          More trashed folders
        </button>
      </Show>
      <Show when={restore.isError}>
        <p role="alert">Could not restore the folder.</p>
      </Show>
    </section>
  );
}

export function WorkspaceNoteMove(props: {
  id: string;
  current?: string | null;
  folders: ReadonlyArray<{ id: string; name: string }>;
}) {
  const mutation = useWorkspaceFiling();
  const [open, setOpen] = createSignal(false);
  const [target, setTarget] = createSignal('');
  return (
    <div>
      <button
        type="button"
        class="rounded border border-edge px-3 py-1"
        aria-expanded={open()}
        onClick={() => {
          setTarget(props.current ?? '');
          setOpen(!open());
          mutation.reset();
        }}
      >
        Move note
      </button>
      <Show when={open()}>
        <form
          class="flex flex-wrap gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            mutation.mutate(
              { action: 'move', id: props.id, folder: target() },
              { onSuccess: () => setOpen(false) }
            );
          }}
        >
          <select
            aria-label="Destination folder"
            value={target()}
            onChange={(e) => setTarget(e.currentTarget.value)}
          >
            <option value="">Workspace root</option>
            <For each={props.folders}>
              {(f) => <option value={f.id}>{f.name}</option>}
            </For>
          </select>
          <button
            type="submit"
            disabled={mutation.isPending || target() === (props.current ?? '')}
          >
            Apply move
          </button>
          <p class="text-xs text-ink-muted">
            The note will inherit access from its destination. Direct shares
            stay in place.
          </p>
        </form>
      </Show>
      <Show when={mutation.isError}>
        <p role="alert">
          Could not move the note. Check your access to the destination.
        </p>
      </Show>
    </div>
  );
}
