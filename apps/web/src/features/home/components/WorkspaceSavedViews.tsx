import {
  DeleteSavedViewConfirmation,
  SavedViewForm,
} from '@app/features/saved-views/components/saved-view-dialog';
import { usePending } from '@app/observability/flow';
import { startUiOperation } from '@app/observability/ui-operation';
import { fireAndForget } from '@core/util/fireAndForget';
import { thrownResultErrorHasCode } from '@core/util/result';
import {
  isCurrentQueryAccount,
  type QueryAccount,
} from '@queries/auth/account-scope';
import { queryReadyGate } from '@queries/gate';
import type { SavedViewDefinition } from '@service-storage/generated/schemas';
import { Button, Dialog } from '@ui';
import { createMemo, createSignal, For, Show } from 'solid-js';
import { v7 as uuidv7 } from 'uuid';
import {
  WORKSPACE_SAVED_VIEW_KIND,
  type WorkspaceSavedViewConfig,
  workspaceSavedViewConfig,
  type WorkspaceSavedViewFilters,
} from '../core/workspace-saved-view';
import {
  isSavedViewChanged,
  useWorkspaceSavedViewMutation,
  useWorkspaceSavedViews,
  type WorkspaceSavedViewChange,
} from '../queries/workspace-saved-views';

type ViewDialog =
  | { action: 'create'; id: string; config: WorkspaceSavedViewConfig }
  | { action: 'rename' | 'delete'; id: string; name: string; revision: number };

export function WorkspaceSavedViews(props: {
  account: QueryAccount;
  filters: WorkspaceSavedViewFilters;
  onOpen: (filters: WorkspaceSavedViewFilters) => void;
}) {
  const views = useWorkspaceSavedViews(props.account);
  usePending('workspace.saved_views', () => views.isLoading);
  const mutation = useWorkspaceSavedViewMutation(props.account);
  const [dialog, setDialog] = createSignal<ViewDialog>();
  const [unsupported, setUnsupported] = createSignal<string>();

  const config = createMemo(
    () =>
      workspaceSavedViewConfig.safeParse({
        kind: WORKSPACE_SAVED_VIEW_KIND,
        version: 1,
        filters: props.filters,
      }).data
  );
  const rows = createMemo(() => {
    if (
      !queryReadyGate(views) ||
      thrownResultErrorHasCode(views.error, 'UNAUTHORIZED') ||
      thrownResultErrorHasCode(views.error, 'FORBIDDEN')
    ) {
      return [];
    }
    return views.data.pages.flatMap((page) => page.views);
  });
  const mutationError = () => {
    if (!mutation.isError) return;
    if (isSavedViewChanged(mutation.error)) {
      return 'This view changed or was removed. Close this dialog and try again.';
    }
    return 'Could not change the saved view. Try again.';
  };

  function open(view: SavedViewDefinition) {
    if (!isCurrentQueryAccount(props.account)) return;
    const parsed = workspaceSavedViewConfig.safeParse(view.config);
    if (!parsed.success) {
      setUnsupported(view.name);
      return;
    }
    setUnsupported(undefined);
    const operation = startUiOperation('workspace.saved_view.open', {
      attributes: { 'saved_view.id': view.id },
    });
    operation.run(() => props.onOpen(parsed.data.filters));
    operation.afterPaint();
  }

  function openDialog(next: ViewDialog) {
    mutation.reset();
    setDialog(next);
  }

  function manage(view: SavedViewDefinition, action: 'rename' | 'delete') {
    openDialog({ action, id: view.id, name: view.name, revision: view.revision });
  }

  function closeDialog(open: boolean) {
    if (!open && !mutation.isPending) setDialog(undefined);
  }

  function submit(change: WorkspaceSavedViewChange) {
    if (mutation.isPending) return;
    mutation.mutate(change, { onSuccess: () => setDialog(undefined) });
  }

  return (
    <section aria-label="Saved views" class="flex flex-col gap-2">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h2 class="font-medium">Saved views</h2>
        <Button
          variant="secondary"
          size="sm"
          disabled={!config()}
          onClick={() => {
            const current = config();
            if (!current) return;
            openDialog({ action: 'create', id: uuidv7(), config: current });
          }}
        >
          Save filters
        </Button>
      </div>
      <p class="text-sm text-ink-muted">
        Save a folder filter or applied search. Only you can see your views.
      </p>
      <Show when={views.isPending}>
        <p role="status" class="text-sm text-ink-muted">
          Loading saved views…
        </p>
      </Show>
      <Show when={views.isError}>
        <Button
          variant="ghost"
          size="sm"
          class="self-start"
          onClick={() =>
            fireAndForget(views.refetch(), 'workspace-saved-views')
          }
        >
          Could not load saved views. Retry
        </Button>
      </Show>
      <ul class="divide-y divide-edge">
        <For each={rows()}>
          {(view) => (
            <li class="flex flex-wrap items-center gap-x-2 py-1">
              <Button
                variant="link"
                class="min-w-0 max-w-full"
                onClick={() => open(view)}
              >
                <span class="whitespace-normal wrap-anywhere">{view.name}</span>
              </Button>
              <div class="flex items-center gap-1">
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={`Rename ${view.name}`}
                  onClick={() => manage(view, 'rename')}
                >
                  Rename
                </Button>
                <Button
                  variant="danger-ghost"
                  size="sm"
                  aria-label={`Delete ${view.name}`}
                  onClick={() => manage(view, 'delete')}
                >
                  Delete
                </Button>
              </div>
            </li>
          )}
        </For>
      </ul>
      <Show when={unsupported()}>
        {(name) => (
          <p role="alert" class="text-sm wrap-anywhere">
            This version cannot open "{name()}".
          </p>
        )}
      </Show>
      <Show when={views.hasNextPage}>
        <Button
          variant="ghost"
          size="sm"
          class="self-start"
          disabled={views.isFetching}
          onClick={() =>
            fireAndForget(views.fetchNextPage(), 'workspace-saved-views')
          }
        >
          More saved views
        </Button>
      </Show>
      <Show when={dialog()} keyed>
        {(active) =>
          active.action === 'delete' ? (
            <DeleteSavedViewConfirmation
              open
              onOpenChange={closeDialog}
              name={active.name}
              description="This removes the saved filter, not the documents it matches."
              error={mutationError()}
              pending={mutation.isPending}
              onDelete={() =>
                submit({
                  action: 'delete',
                  id: active.id,
                  expectedRevision: active.revision,
                })
              }
            />
          ) : (
            <Dialog
              open
              position="center"
              class="w-100"
              onOpenChange={closeDialog}
            >
              <SavedViewForm
                name={active.action === 'rename' ? active.name : ''}
                title={
                  active.action === 'rename'
                    ? `Rename "${active.name}"`
                    : 'Save view'
                }
                submitLabel={
                  active.action === 'rename' ? 'Rename' : 'Save view'
                }
                onOpenChange={closeDialog}
                error={mutationError()}
                pending={mutation.isPending}
                onSave={(name) => {
                  if (active.action === 'create') {
                    submit({ ...active, name });
                  } else {
                    submit({
                      action: 'rename',
                      id: active.id,
                      name,
                      expectedRevision: active.revision,
                    });
                  }
                }}
              />
            </Dialog>
          )
        }
      </Show>
    </section>
  );
}
