import { WorkspaceNewFolder } from '@app/features/home/components/WorkspaceNewFolder';
import { t } from '@app/lib/i18n';
import { useSplitLayout } from '@components/app/split-layout/layout';
import { useSplitPanelOrThrow } from '@components/app/split-layout/layoutUtils';
import { SplitPanel } from '@components/app/split-panel';
import { toast } from '@core/component/Toast/Toast';
import { isTouchDevice } from '@core/mobile/isTouchDevice';
import { fireAndForget } from '@core/util/fireAndForget';
import ArrowCounterClockwise from '@icon/system/regular/arrow-counter-clockwise.svg';
import ArrowSquareOutIcon from '@icon/system/regular/arrow-square-out.svg';
import FolderIcon from '@icon/system/regular/folder.svg';
import { onMount, Suspense } from 'solid-js';
import type { FolderDraft, FolderSubmission } from './core/folder-composer';
import { driveFolderContent } from './drive-hosted-content';
import { createFolderCommands } from './queries/folder-creation';
import { CreateFolder } from './views/create-folder';

type FolderComposeProps = {
  parentId?: string;
  destination?: string;
  source?: string;
  initialDraft?: FolderDraft;
};

async function settleFolderSubmission(
  submission: FolderSubmission,
  options: FolderComposeProps,
  layout: Pick<
    ReturnType<typeof useSplitLayout>,
    'popoverSplit' | 'openWithSplit'
  >
) {
  const outcome = await submission.result;
  if (outcome.type === 'failed') {
    toast.failure(t('entityActions.toastFolderCreateFailed'), {
      subtext: outcome.draft.error ?? t('common.pleaseTryAgain'),
      stack: true,
      actions: [
        {
          label: t('common.retry'),
          icon: ArrowCounterClockwise,
          onClick: () => {
            layout.popoverSplit({
              type: 'component',
              id: 'folder-compose',
              params: { ...options, initialDraft: outcome.draft },
            });
          },
        },
      ],
    });
    return;
  }
  toast.success(t('entityActions.toastFolderCreated', { name: outcome.name }), {
    titleIcon: FolderIcon,
    dismissStyle: 'icon',
    stack: true,
    actions: [
      {
        label: t('entityActions.open'),
        icon: ArrowSquareOutIcon,
        trailingIcon: true,
        onClick: () => {
          layout.openWithSplit({ type: 'project', id: outcome.id });
        },
      },
    ],
  });
}

export function FolderComposeView(props: FolderComposeProps) {
  const layout = useSplitLayout();
  const panel = useSplitPanelOrThrow();
  onMount(() => panel.handle.setDisplayName('New folder'));
  const close = () => panel.handle.close();
  if (import.meta.env.MODE === 'selfhost') {
    return (
      <SplitPanel.Root>
        <SplitPanel.Body>
          <section class="p-5" aria-label="Create workspace folder">
            <WorkspaceNewFolder
              parentId={props.parentId}
              onCreated={(id) => {
                close();
                layout.openWithSplit(driveFolderContent(id));
              }}
            />
          </section>
        </SplitPanel.Body>
      </SplitPanel.Root>
    );
  }
  const commands = createFolderCommands({
    parentId: props.parentId,
    source: props.source,
  });
  return (
    <SplitPanel.Root class="bg-transparent">
      <SplitPanel.Body>
        <Suspense>
          <CreateFolder
            commands={commands}
            showUploads={!isTouchDevice()}
            destination={
              props.destination ??
              (props.parentId ? 'Selected folder' : 'Drive')
            }
            initialDraft={props.initialDraft}
            onClose={close}
            onExpand={
              panel.handle.isPopover()
                ? (initialDraft) => {
                    layout.openWithSplit(
                      {
                        type: 'component',
                        id: 'folder-compose',
                        params: { ...props, initialDraft },
                      },
                      { preferNewSplit: true }
                    );
                    close();
                  }
                : undefined
            }
            onSubmit={(submission) => {
              const options = {
                parentId: props.parentId,
                destination: props.destination,
                source: props.source,
              };
              close();
              fireAndForget(
                settleFolderSubmission(submission, options, layout),
                'drive-view'
              );
            }}
          />
        </Suspense>
      </SplitPanel.Body>
    </SplitPanel.Root>
  );
}
