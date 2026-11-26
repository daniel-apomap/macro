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
      return status?.type === 'SelectOption' ? (status.value[0] ?? '') : '';
    },
  };
}

export function WorkspaceTaskStatus(props: { id: string }) {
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
        <TaskStatusEditor id={props.id} />
      </Show>
    </div>
  );
}
function TaskStatusEditor(props: { id: string }) {
  const account = useQueryAccount(),
    client = useQueryClient();
  const query = useQuery(() => taskStatusOptions(account(), props.id));
  usePending('workspace.task-status', () => query.isLoading);
  const set = useMutation(() => ({
    meta: { queryAccount: account() },
    mutationFn: async (value: string, ctx) => {
      const scope = mutationQueryAccount(ctx),
        id = props.id;
      assertQueryAccount(scope);
      await throwOnErr(() =>
        dssFetch(
          `/properties/entities/DOCUMENT/${encodeURIComponent(id)}/${SYSTEM_PROPERTY_IDS.STATUS}`,
          {
            method: 'PUT',
            body: JSON.stringify({
              value: { type: 'select_option', option_id: value },
            }),
          }
        )
      );
      assertQueryAccount(scope);
      await client.invalidateQueries({
        queryKey: taskStatusOptions(scope, id).queryKey,
      });
    },
  }));
  return (
    <div>
      <Show when={query.isSuccess}>
        <select
          aria-label="Task workflow status"
          value={query.data ?? ''}
          disabled={set.isPending}
          onChange={(e) => set.mutate(e.currentTarget.value)}
        >
          <option value="" disabled>
            Choose status
          </option>
          <For each={TASK_STATUS_OPTIONS}>
            {(o) => <option value={o.value}>{o.label}</option>}
          </For>
        </select>
      </Show>
      <Show when={query.isError || set.isError}>
        <p role="alert">
          Could not load or change task status. Check your access.
        </p>
      </Show>
    </div>
  );
}
