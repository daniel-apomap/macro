import { t } from '@app/lib/i18n';
import { usePending } from '@app/observability/flow';
import { fireAndForget } from '@core/util/fireAndForget';
import type { QueryAccount } from '@queries/auth/account-scope';
import { useQueryAccount } from '@queries/auth/use-query-account';
import { Button, buttonClasses } from '@ui';
import { createSignal, For, onCleanup, Show } from 'solid-js';
import { v7 as uuidv7 } from 'uuid';
import {
  useUploadWorkspaceFile,
  useWorkspaceFiles,
  workspaceFileDownloadUrl,
} from '../queries/workspace-files';

export function WorkspaceFiles(props: { folder?: string }) {
  const account = useQueryAccount();

  return (
    <section class="flex flex-col gap-2" aria-label={t('workspaceFiles.title')}>
      <h2 class="font-medium">{t('workspaceFiles.title')}</h2>
      <Show
        when={props.folder}
        keyed
        fallback={
          <p class="text-sm text-ink-muted">{t('workspaceFiles.pickFolder')}</p>
        }
      >
        {(folder) => (
          <Show when={account()} keyed>
            {(scope) => <FolderFiles folder={folder} scope={scope} />}
          </Show>
        )}
      </Show>
    </section>
  );
}

function FolderFiles(props: { folder: string; scope: QueryAccount }) {
  const abort = new AbortController();
  onCleanup(() => abort.abort());
  const files = useWorkspaceFiles(props.scope, props.folder);
  usePending('workspace.files', () => files.isLoading);
  const upload = useUploadWorkspaceFile(
    props.scope,
    props.folder,
    abort.signal
  );
  const [selection, setSelection] = createSignal<{ id: string; file: File }>();
  const firstPage = () => (files.isSuccess ? files.data.pages[0] : undefined);
  const tooLarge = () =>
    (selection()?.file.size ?? 0) > (firstPage()?.max_upload_bytes ?? 0);

  return (
    <>
      <Show when={files.isPending}>
        <p role="status">{t('workspaceFiles.loading')}</p>
      </Show>
      <Show when={files.isError}>
        <p role="alert">{t('workspaceFiles.loadError')}</p>
        <Button
          class="self-start"
          variant="secondary"
          onClick={() => fireAndForget(files.refetch(), 'workspace-files')}
        >
          {t('workspaceFiles.retry')}
        </Button>
      </Show>
      <Show when={firstPage() === null}>
        <p class="text-sm text-ink-muted">{t('workspaceFiles.disabled')}</p>
      </Show>
      <Show when={firstPage()}>
        {(page) => (
          <>
            <p class="text-sm text-ink-muted">
              {t('workspaceFiles.downloadOnly')}
            </p>
            <Show when={page().can_upload}>
              <form
                class="flex flex-col gap-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  const current = selection();
                  if (!current || tooLarge() || upload.isPending) return;
                  upload.mutate(current, {
                    onSuccess: () => setSelection(undefined),
                  });
                }}
              >
                <label class="flex flex-wrap items-center gap-2">
                  {t('workspaceFiles.chooseFile')}
                  <input
                    type="file"
                    class="max-w-full min-w-0 touch:min-h-11"
                    disabled={upload.isPending}
                    onChange={(event) => {
                      const file = event.currentTarget.files?.[0];
                      if (!file) return;
                      // Keep the same ID and File on retry, including after a lost reply.
                      setSelection({ id: uuidv7(), file });
                      upload.reset();
                      event.currentTarget.value = '';
                    }}
                  />
                </label>
                <Show when={selection()}>
                  {(item) => (
                    <div class="flex min-w-0 flex-wrap items-center gap-2">
                      <span class="truncate" title={item().file.name}>
                        {item().file.name}
                      </span>
                      <Button
                        type="submit"
                        disabled={tooLarge() || upload.isPending}
                      >
                        {upload.isPending
                          ? t('workspaceFiles.uploading')
                          : t('workspaceFiles.upload')}
                      </Button>
                    </div>
                  )}
                </Show>
                <Show when={tooLarge()}>
                  <p role="alert">
                    {t('workspaceFiles.tooLarge', {
                      limit: page().max_upload_bytes / (1024 * 1024),
                    })}
                  </p>
                </Show>
              </form>
            </Show>
            <Show when={upload.isError}>
              <p role="alert">{t('workspaceFiles.uploadError')}</p>
            </Show>
            <Show when={upload.isSuccess}>
              <p role="status">{t('workspaceFiles.uploaded')}</p>
            </Show>
            <Show when={page().files.length === 0}>
              <p class="text-sm text-ink-muted">{t('workspaceFiles.empty')}</p>
            </Show>
            <ul class="divide-y divide-edge">
              <For
                each={files.data?.pages.flatMap((page) => page?.files ?? [])}
              >
                {(file) => (
                  <li class="flex items-center justify-between gap-3 py-2">
                    <div class="min-w-0">
                      <p class="truncate" title={file.name}>
                        {file.name}
                      </p>
                      <p class="text-xs text-ink-muted">
                        {t('workspaceFiles.size', { count: file.size })}
                      </p>
                    </div>
                    <a
                      download=""
                      class={buttonClasses({
                        variant: 'secondary',
                        class: 'shrink-0 touch:min-h-11',
                      })}
                      href={workspaceFileDownloadUrl(props.folder, file.id)}
                      aria-label={t('workspaceFiles.downloadName', {
                        name: file.name,
                      })}
                    >
                      {t('workspaceFiles.download')}
                    </a>
                  </li>
                )}
              </For>
            </ul>
            <Show when={files.hasNextPage}>
              <Button
                class="self-start"
                variant="secondary"
                disabled={files.isFetchingNextPage}
                onClick={() =>
                  fireAndForget(files.fetchNextPage(), 'workspace-files')
                }
              >
                {t('workspaceFiles.more')}
              </Button>
            </Show>
          </>
        )}
      </Show>
    </>
  );
}
