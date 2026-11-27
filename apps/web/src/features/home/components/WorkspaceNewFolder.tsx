import { createSignal, Show } from 'solid-js';
import { useNewWorkspaceFolder } from '../queries/workspace-notes';

export function WorkspaceNewFolder(props: {
  parentId?: string;
  onCreated?(id: string): void;
}) {
  const [name, setName] = createSignal('');
  const create = useNewWorkspaceFolder();
  return (
    <>
      <form
        class="flex flex-wrap gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          create.mutate(
            { name: name().trim(), projectParentId: props.parentId },
            {
              onSuccess: (folder) => {
                setName('');
                props.onCreated?.(folder.id);
              },
            }
          );
        }}
      >
        <input
          class="min-w-0 flex-1 rounded border border-edge bg-panel px-3 py-2"
          required
          aria-label="New folder name"
          placeholder="Folder name"
          value={name()}
          onInput={(event) => setName(event.currentTarget.value)}
        />
        <button
          class="rounded border border-edge px-3 py-1"
          disabled={create.isPending || !name().trim()}
          type="submit"
        >
          New folder
        </button>
      </form>
      <Show when={create.isError}>
        <p role="alert">Could not create the folder. Check your edit access.</p>
      </Show>
    </>
  );
}
