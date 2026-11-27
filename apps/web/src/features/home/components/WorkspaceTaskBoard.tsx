import { TASK_STATUS_OPTIONS } from '@app/features/entity/utils/task-properties';
import { SYSTEM_PROPERTY_IDS } from '@property/constants';
import type { DocumentSearchResponseItemWithMetadata } from '@service-search/generated/models/documentSearchResponseItemWithMetadata';
import { createMemo, For } from 'solid-js';
import { workspaceNoteUrl } from '../queries/workspace-notes';
import { WorkspaceTaskStatus } from './WorkspaceTaskStatus';

export function WorkspaceTaskBoard(props: {
  tasks: DocumentSearchResponseItemWithMetadata[];
  user?: string;
}) {
  const columns = createMemo(() => {
    const statuses = TASK_STATUS_OPTIONS.map(({ label, value }) => ({
      label,
      value: String(value),
      tasks: [] as DocumentSearchResponseItemWithMetadata[],
    }));
    const unset = {
      label: 'No status',
      value: '',
      tasks: [] as DocumentSearchResponseItemWithMetadata[],
    };
    for (const task of props.tasks) {
      const status = task.properties?.find(
        (p) => p.definition.id === SYSTEM_PROPERTY_IDS.STATUS
      )?.value;
      const id = status?.type === 'SelectOption' ? status.value[0] : undefined;
      (statuses.find((col) => col.value === id) ?? unset).tasks.push(task);
    }
    return unset.tasks.length ? [...statuses, unset] : statuses;
  });
  return (
    <section aria-label="Task board" class="grid gap-2 sm:grid-cols-2">
      <For each={columns()}>
        {(column) => (
          <section
            aria-label={column.label}
            class="min-w-0 rounded border border-edge p-2"
          >
            <h2 class="font-medium">
              {column.label} ({column.tasks.length})
            </h2>
            <ul>
              <For each={column.tasks}>
                {(task) => (
                  <li class="mt-2">
                    <a
                      class="block break-words"
                      href={workspaceNoteUrl(task.id)}
                    >
                      {task.name}
                    </a>
                    <WorkspaceTaskStatus
                      id={task.id}
                      owner={props.user === task.owner_id}
                    />
                  </li>
                )}
              </For>
            </ul>
          </section>
        )}
      </For>
    </section>
  );
}
