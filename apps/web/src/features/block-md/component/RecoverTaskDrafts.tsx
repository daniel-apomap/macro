import { t } from '@app/lib/i18n';
import { useMutationState } from '@tanstack/solid-query';
import { Button } from '@ui';
import { For, Show } from 'solid-js';
import {
  type TaskComposerSubmission,
  taskSubmissionKey,
} from '../util/taskComposerSubmissions';

export function RecoverTaskDrafts(props: {
  userId: string;
  drafts: TaskComposerSubmission[];
  onOpen: (id: string) => void;
}) {
  const pending = useMutationState(() => ({
    filters: {
      mutationKey: taskSubmissionKey(props.userId),
      status: 'pending',
    },
    select: (mutation) => mutation.options.mutationKey?.[2],
  }));

  return (
    <Show when={props.drafts.length > 0}>
      <div class="border-b border-edge-muted p-3 text-sm">
        <p>{t('workspaceTasks.unconfirmedTaskDrafts')}</p>
        <For each={props.drafts}>
          {(draft) => {
            const title = () =>
              draft.draft.title || t('workspaceTasks.untitledTask');
            const creating = () => pending().includes(draft.id);
            return (
              <Button
                variant="secondary"
                class="mt-2 max-w-full"
                tooltip={title()}
                disabled={creating()}
                onClick={() => props.onOpen(draft.id)}
              >
                <span class="truncate">
                  {creating()
                    ? t('workspaceTasks.creatingTaskDraft', { title: title() })
                    : t('workspaceTasks.recoverTaskDraft', { title: title() })}
                </span>
              </Button>
            );
          }}
        </For>
      </div>
    </Show>
  );
}
