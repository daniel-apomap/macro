import { usePending } from '@app/observability/flow';
import { fireAndForget } from '@core/util/fireAndForget';
import { createSignal, For, Show } from 'solid-js';
import {
  useWorkspaceFiling,
  useWorkspaceFolders,
} from '../queries/workspace-notes';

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
