import { formatLocale, t } from '@app/lib/i18n';
import { fireAndForget } from '@core/util/fireAndForget';
import CopyIcon from '@icon/system/regular/copy.svg';
import TrashIcon from '@icon/system/regular/trash-simple.svg';
import { Telemetry } from '@macro-inc/observability';
import { databaseWebhookUrl } from '@service-storage/databases';
import type { DatabaseWebhookResponse } from '@service-storage/generated/schemas/databaseWebhookResponse';
import type { TableDetail } from '@service-storage/generated/schemas/tableDetail';
import { Button } from '@ui/components/Button';
import { CopyButton } from '@ui/components/CopyButton';
import { Dialog } from '@ui/components/Dialog';
import { Input } from '@ui/components/Input';
import { Panel } from '@ui/components/Panel';
import { Skeleton } from '@ui/components/Skeleton';
import { createEffect, createSignal, For, on, onCleanup, Show } from 'solid-js';
import { toast } from '../../../lib/core/component/Toast/Toast';
import { toViewColumn } from '../../database/queries/column-detail';
import { webhookCurl, webhookExamplePayload } from '../core/webhook-example';
import {
  createTableWebhook,
  deleteTableWebhook,
  useTableWebhooks,
} from '../queries/webhooks';

/** A webhook just created, with the token that is shown only now. */
type CreatedWebhook = { webhook: DatabaseWebhookResponse; token: string };

function copy(text: string) {
  return navigator.clipboard.writeText(text).catch(() => {
    toast.failure(t('databaseEditor.copyFailed'));
    return false as const;
  });
}

/** Webhooks that insert rows into one table: create one, copy its URL, delete old ones. */
export function WebhooksDialog(props: {
  databaseId: string;
  table: TableDetail;
  onClose: () => void;
  returnFocus?: HTMLElement;
}) {
  const { webhooks, failed, ready } = useTableWebhooks(
    () => props.databaseId,
    () => props.table.table.id
  );
  const [created, setCreated] = createSignal<CreatedWebhook>();
  const [pending, setPending] = createSignal(false);
  let initialCreationHandled = false;
  let disposed = false;
  onCleanup(() => {
    disposed = true;
  });
  const example = () =>
    webhookExamplePayload(
      props.table.columns.map(toViewColumn),
      new Date().toISOString().slice(0, 10)
    );

  async function create() {
    if (pending()) return;
    initialCreationHandled = true;
    setPending(true);
    const databaseId = props.databaseId;
    const tableId = props.table.table.id;
    const result = await Telemetry.span(
      'database.webhook.create',
      async (span) => {
        span.setAttr('database.id', databaseId);
        span.setAttr('table.id', tableId);
        const result = await createTableWebhook(databaseId, tableId);
        if (result.isErr()) span.error('Could not create a webhook');
        return result;
      }
    );
    if (disposed) return;
    setPending(false);
    if (props.databaseId !== databaseId || props.table.table.id !== tableId)
      return;
    result.match(setCreated, () =>
      toast.failure(t('databaseEditor.webhookCreateFailed'))
    );
  }

  createEffect(
    on(
      () => (ready() ? webhooks() : undefined),
      (loaded) => {
        if (loaded === undefined || initialCreationHandled) return;
        initialCreationHandled = true;
        if (loaded.length === 0) {
          fireAndForget(create(), 'database-webhooks');
        }
      }
    )
  );

  async function remove(webhook: DatabaseWebhookResponse) {
    const result = await deleteTableWebhook(props.databaseId, webhook.id);
    result.match(
      () => {
        if (created()?.webhook.id === webhook.id) setCreated(undefined);
      },
      () => toast.failure(t('databaseEditor.webhookDeleteFailed'))
    );
  }

  return (
    <Dialog
      open
      class="w-160 max-w-[calc(100vw-2rem)]"
      onOpenChange={(open) => !open && !pending() && props.onClose()}
      onCloseAutoFocus={(event) => {
        if (props.returnFocus?.isConnected) {
          event.preventDefault();
          props.returnFocus.focus();
        }
      }}
    >
      <Panel>
        <Panel.Body>
          <div class="flex min-w-0 flex-col gap-4 p-5">
            <div>
              <Dialog.Title class="text-base font-semibold">
                {t('databaseEditor.webhooks')}
              </Dialog.Title>
              <Dialog.Description class="mt-1 text-sm text-ink-muted">
                {t('databaseEditor.webhookDescription', {
                  name: props.table.table.name,
                })}
              </Dialog.Description>
            </div>
            <Show when={created()}>
              {(fresh) => {
                const url = () => databaseWebhookUrl(fresh().token);
                const curl = () => webhookCurl(url(), example());
                return (
                  <div class="flex flex-col gap-3">
                    <label class="flex flex-col gap-1.5 text-sm">
                      {t('databaseEditor.webhookUrl')}
                      <div class="flex gap-2">
                        <Input
                          readOnly
                          value={url()}
                          class="font-mono text-xs"
                          onFocus={(event) => event.currentTarget.select()}
                        />
                        <CopyButton
                          aria-label={t('databaseEditor.copyWebhookUrl')}
                          tooltip={t('databaseEditor.copyWebhookUrl')}
                          variant="secondary"
                          onClick={() => copy(url())}
                          icon={<CopyIcon class="size-4" />}
                        >
                          {t('databaseEditor.copy')}
                        </CopyButton>
                      </div>
                    </label>
                    <p class="text-xs text-ink-muted">
                      {t('databaseEditor.webhookKeepUrl')}
                    </p>
                    <div class="flex flex-col gap-1.5 text-sm">
                      <div class="flex items-center justify-between">
                        {t('databaseEditor.example')}
                        <CopyButton
                          aria-label={t('databaseEditor.copyExample')}
                          tooltip={t('databaseEditor.copyExample')}
                          size="sm"
                          variant="ghost"
                          onClick={() => copy(curl())}
                          icon={<CopyIcon class="size-3.5" />}
                        >
                          {t('databaseEditor.copy')}
                        </CopyButton>
                      </div>
                      <pre class="max-h-56 overflow-auto rounded-md border border-edge-muted bg-canvas-base p-3 text-xs">
                        {curl()}
                      </pre>
                    </div>
                  </div>
                );
              }}
            </Show>
            <Show when={failed()}>
              <p class="text-sm text-failure" role="alert">
                {t('databaseEditor.webhookLoadFailed')}
              </p>
            </Show>
            <Show when={webhooks() === undefined && !failed()}>
              <Skeleton.Root
                label="Loading webhooks"
                class="rounded-md border border-edge-muted"
              >
                <span class="flex items-center gap-3 px-3 py-2">
                  <Skeleton.Line size="xs" width={64} />
                  <Skeleton.Line size="xs" width="1/3" class="flex-1" />
                  <Skeleton.Box radius="md" class="size-7" />
                </span>
              </Skeleton.Root>
            </Show>
            <Show when={webhooks()?.length}>
              <ul class="flex flex-col divide-y divide-edge-muted rounded-md border border-edge-muted text-sm">
                <For each={webhooks()}>
                  {(webhook) => (
                    <li class="flex items-center gap-3 px-3 py-2">
                      <span class="font-mono text-xs">
                        {webhook.tokenPrefix}…
                      </span>
                      <span class="flex-1 text-xs text-ink-muted">
                        {t('databaseEditor.webhookCreated', {
                          date: new Date(webhook.createdAt).toLocaleDateString(
                            formatLocale()
                          ),
                        })}
                      </span>
                      <Button
                        aria-label={t('databaseEditor.deleteWebhook')}
                        tooltip={t('databaseEditor.deleteWebhook')}
                        variant="ghost"
                        size="icon-sm"
                        onClick={() =>
                          fireAndForget(remove(webhook), 'database-webhooks')
                        }
                      >
                        <TrashIcon class="size-4" />
                      </Button>
                    </li>
                  )}
                </For>
              </ul>
            </Show>
            <div class="flex justify-end gap-2">
              <Button
                type="button"
                variant="ghost"
                disabled={pending()}
                onClick={props.onClose}
              >
                {t('viewMenus.done')}
              </Button>
              <Button
                type="button"
                variant="primary"
                disabled={pending()}
                onClick={() => fireAndForget(create(), 'database-webhooks')}
              >
                {pending()
                  ? t('databaseEditor.creating')
                  : t('databaseEditor.createWebhook')}
              </Button>
            </div>
          </div>
        </Panel.Body>
      </Panel>
    </Dialog>
  );
}
