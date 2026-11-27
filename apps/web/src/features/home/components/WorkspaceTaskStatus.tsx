import { TASK_STATUS_OPTIONS } from '@app/features/entity/utils/task-properties';
import { usePending } from '@app/observability/flow';
import { throwOnErr } from '@core/util/result';
import { SYSTEM_PROPERTY_IDS } from '@property/constants';
import {
  assertQueryAccount,
  mutationQueryAccount,
  type QueryAccount,
} from '@queries/auth/account-scope';
import { useQueryAccount } from '@queries/auth/use-query-account';
import { propertiesServiceClient } from '@service-properties/client';
import { dssFetch } from '@service-storage/client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/solid-query';
import { createSignal, For, Show } from 'solid-js';

function taskStatusOptions(scope: QueryAccount | undefined, id: string) {
  return {
    queryKey: ['workspace-task-status', scope?.userId, scope?.session, id],
    enabled: !!scope,
    queryFn: async () => {
      const data = await throwOnErr(() =>
        propertiesServiceClient.getEntityProperties({
          entity_type: 'DOCUMENT',
          entity_id: id,
          query: { include_metadata: false },
        })
      );
      const status = data.properties.find(
        (p) => p.definition.id === SYSTEM_PROPERTY_IDS.STATUS
      )?.value;
      const assignees = data.properties.find(
        (p) => p.definition.id === SYSTEM_PROPERTY_IDS.ASSIGNEES
      )?.value;
      return {
        status: status?.type === 'SelectOption' ? (status.value[0] ?? '') : '',
        assignees:
          assignees?.type === 'EntityReference'
            ? assignees.value.map((v) => v.entity_id.replace(/^macro\|/, ''))
            : [],
      };
    },
  };
}

export function WorkspaceTaskStatus(props: { id: string; owner: boolean }) {
  const [open, setOpen] = createSignal(false);
  return (
    <div>
      <button
        type="button"
        class="rounded border border-edge px-3 py-1"
        aria-expanded={open()}
        onClick={() => setOpen(!open())}
      >
        Task status
      </button>
      <Show when={open()}>
        <TaskStatusEditor id={props.id} owner={props.owner} />
      </Show>
    </div>
  );
}
function TaskStatusEditor(props: { id: string; owner: boolean }) {
  const account = useQueryAccount(),
    client = useQueryClient();
  const query = useQuery(() => taskStatusOptions(account(), props.id));
  const [draft, setDraft] = createSignal<string>();
  usePending('workspace.task-status', () => query.isLoading);
  const set = useMutation(() => ({
    meta: { queryAccount: account() },
    mutationFn: async (
      change: { status: string } | { assignees: string },
      ctx
    ) => {
      const scope = mutationQueryAccount(ctx),
        id = props.id;
      assertQueryAccount(scope);
      const property =
        'status' in change
          ? SYSTEM_PROPERTY_IDS.STATUS
          : SYSTEM_PROPERTY_IDS.ASSIGNEES;
      const value =
        'status' in change
          ? { type: 'select_option', option_id: change.status }
          : {
              type: 'multi_entity_reference',
              references: [
                ...new Set(
                  change.assignees
                    .split(',')
                    .map((e) => e.trim().toLowerCase())
                    .filter(Boolean)
                ),
              ].map((email) => ({
                entity_type: 'USER',
                entity_id: `macro|${email}`,
              })),
            };
      await throwOnErr(() =>
        dssFetch(
          `/properties/entities/DOCUMENT/${encodeURIComponent(id)}/${property}`,
          {
            method: 'PUT',
            body: JSON.stringify({ value }),
          }
        )
      );
      assertQueryAccount(scope);
      await client.invalidateQueries({
        queryKey: taskStatusOptions(scope, id).queryKey,
      });
      if ('status' in change)
        await client.invalidateQueries({
          queryKey: ['workspace-notes', scope.userId, scope.session, true],
        });
    },
  }));
  return (
    <div>
      <Show when={query.isSuccess}>
        <select
          aria-label="Task workflow status"
          value={query.data?.status ?? ''}
          disabled={set.isPending}
          onChange={(e) => set.mutate({ status: e.currentTarget.value })}
        >
          <option value="" disabled>
            Choose status
          </option>
          <For each={TASK_STATUS_OPTIONS}>
            {(o) => <option value={o.value}>{o.label}</option>}
          </For>
        </select>
        <p>Assigned to: {query.data?.assignees.join(', ') || 'Nobody'}</p>
        <Show when={props.owner}>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const assignees = draft();
              if (assignees !== undefined)
                set.mutate(
                  { assignees },
                  { onSuccess: () => setDraft(undefined) }
                );
            }}
          >
            <label>
              Task assignees
              <input
                type="email"
                multiple
                value={draft() ?? query.data?.assignees.join(', ') ?? ''}
                onInput={(e) => setDraft(e.currentTarget.value)}
              />
            </label>
            <button
              type="submit"
              disabled={set.isPending || draft() === undefined}
            >
              Save assignees
            </button>
            <p class="text-xs text-ink-muted">
              Assignment grants edit access. To revoke access after unassigning
              someone, use Manage access.
            </p>
          </form>
        </Show>
      </Show>
      <Show when={query.isError || set.isError}>
        <p role="alert">
          Could not load or change task status. Check your access.
        </p>
      </Show>
    </div>
  );
}
