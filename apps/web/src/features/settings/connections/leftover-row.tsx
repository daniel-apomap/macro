import { t } from '@app/lib/i18n';
import { toast } from '@core/component/Toast/Toast';
import { ConnectedAppIcon } from '@core/connectors/ConnectedAppIcon';
import { createConnectAction } from '@core/connectors/connect-action';
import { fireAndForget } from '@core/util/fireAndForget';
import PlugIcon from '@icon/system/regular/plug.svg';
import {
  useRemoveConnectorMutation,
  useUpdateConnectorMutation,
} from '@queries/connectors';
import { Button, Dialog, Panel } from '@ui';
import { createSignal, type JSX } from 'solid-js';
import { match } from 'ts-pattern';
import { ConnectAction } from '../integration-ui';
import {
  type ConnectionMenuItem,
  ConnectionRowActions,
} from './connection-more';
import {
  type DisconnectConfirm,
  DisconnectConfirmDialog,
} from './disconnect-confirm';
import {
  IntegrationListRow,
  type IntegrationStatus,
} from './integrations-list';
import type { Leftover } from './model';

/** Apps read as agent tools; servers added by URL are custom. */
export function leftoverCategories(leftover: Leftover): string[] {
  return leftover.kind === 'server' ? ['Custom MCP'] : ['Agent tools'];
}

export function LeftoverRow(props: { leftover: Leftover }) {
  const [disconnect, setDisconnect] = createSignal<DisconnectConfirm | null>(
    null
  );
  const [renaming, setRenaming] = createSignal(false);
  const [nameDraft, setNameDraft] = createSignal('');
  const update = useUpdateConnectorMutation();
  const removal = useRemoveConnectorMutation();
  const { connect, busy: connectBusy } = createConnectAction({
    key: () => props.leftover.key,
    name: () => props.leftover.title,
  });

  const busy = () => update.isPending || removal.isPending || connectBusy();
  const updateFailure = () =>
    props.leftover.kind === 'server'
      ? t('settingsIntegrations.updateServerFailed')
      : t('settingsIntegrations.updateConnectorFailed');

  const setEnabled = (enabled: boolean) =>
    update.mutate(
      { key: props.leftover.key, enabled },
      { onError: () => toast.failure(updateFailure()) }
    );

  const remove = (connected: boolean) =>
    removal.mutate(
      { key: props.leftover.key },
      {
        onError: () =>
          toast.failure(
            connected
              ? t('settingsIntegrations.disconnectFailed')
              : t('settingsIntegrations.removeFailed')
          ),
      }
    );

  const startConnect = () => fireAndForget(connect(), 'connections-settings');

  const askRemove = (connected: boolean) =>
    setDisconnect({
      title: connected
        ? t('settingsIntegrations.disconnectFromMacro')
        : t('settingsIntegrations.remove'),
      body: connected
        ? t('settingsIntegrations.disconnectNamed', {
            app: props.leftover.title,
          })
        : t('settingsIntegrations.removeNamed', { app: props.leftover.title }),
      confirmLabel: connected
        ? t('settingsIntegrations.disconnect')
        : t('settingsIntegrations.remove'),
      onConfirm: () => remove(connected),
    });

  const openRename = () => {
    setNameDraft(props.leftover.title);
    setRenaming(true);
  };

  const saveRename = () => {
    const name = nameDraft().trim();
    if (!name) return;
    update.mutate(
      { key: props.leftover.key, name },
      {
        onSuccess: () => setRenaming(false),
        onError: () =>
          toast.failure(t('settingsIntegrations.updateServerFailed')),
      }
    );
  };

  const disconnectItem = (connected = true): ConnectionMenuItem => ({
    label: connected
      ? t('settingsIntegrations.disconnect')
      : t('settingsIntegrations.remove'),
    onSelect: () => askRemove(connected),
    disabled: busy(),
    danger: true,
    icon: 'disconnect',
  });

  // Only a server added by URL is named by the user.
  const renameItem = (): ConnectionMenuItem => ({
    label: t('common.rename'),
    onSelect: openRename,
    disabled: busy(),
    icon: 'rename',
  });

  const reconnectItem = (): ConnectionMenuItem => ({
    label: t('settingsIntegrations.reconnect'),
    icon: 'reconnect',
    onSelect: startConnect,
    disabled: busy(),
  });

  // A server added by URL can count as connected without a sign-in, so its
  // sign-in stays in reach in every state: on the row while it is not
  // connected, in the menu otherwise.
  // A server needs reauth when its grant is dead: a sign-in that never
  // finished, or an expired token with no refresh. Either way, sign in.
  const signInAction = () => (
    <ConnectAction
      label={t('settingsIntegrations.signIn')}
      ariaLabel={t('settingsIntegrations.signInNamed', {
        app: props.leftover.title,
      })}
      onClick={startConnect}
      loading={connectBusy()}
      disabled={busy()}
    />
  );

  const signInItem = (): ConnectionMenuItem => ({
    label: t('settingsIntegrations.signIn'),
    icon: 'reconnect',
    onSelect: startConnect,
    disabled: busy(),
  });

  const serverActions = (): JSX.Element =>
    match(props.leftover.status)
      .with('not-connected', 'action-required', () => (
        <ConnectionRowActions
          primary={signInAction()}
          items={[
            renameItem(),
            // A server never signed in to holds nothing to disconnect.
            disconnectItem(props.leftover.status === 'action-required'),
          ]}
        />
      ))
      .with('connected', () => (
        <ConnectionRowActions
          items={[
            {
              label: t('settingsIntegrations.disable'),
              onSelect: () => setEnabled(false),
              disabled: busy(),
              icon: 'disable',
            },
            renameItem(),
            signInItem(),
            disconnectItem(),
          ]}
        />
      ))
      .with('off', () => (
        <ConnectionRowActions
          primary={
            <ConnectAction
              label={t('settingsIntegrations.enable')}
              variant="neutral"
              onClick={() => setEnabled(true)}
              disabled={busy()}
            />
          }
          items={[renameItem(), signInItem(), disconnectItem()]}
        />
      ))
      .exhaustive();

  const appActions = (): JSX.Element =>
    match(props.leftover.status)
      .with('not-connected', 'action-required', () => (
        <ConnectionRowActions
          primary={
            <ConnectAction
              label={t('settingsIntegrations.connect')}
              onClick={startConnect}
              disabled={busy()}
            />
          }
          items={[disconnectItem()]}
        />
      ))
      .with('connected', () => (
        <ConnectionRowActions
          primary={
            props.leftover.kind === 'app' && props.leftover.needsMoreAccess ? (
              <ConnectAction
                label="Grant access"
                onClick={startConnect}
                disabled={busy()}
              />
            ) : undefined
          }
          items={[
            {
              label: t('settingsIntegrations.disable'),
              onSelect: () => setEnabled(false),
              disabled: busy(),
              icon: 'disable',
            },
            reconnectItem(),
            disconnectItem(),
          ]}
        />
      ))
      .with('off', () => (
        <ConnectionRowActions
          primary={
            <ConnectAction
              label={t('settingsIntegrations.enable')}
              variant="neutral"
              onClick={() => setEnabled(true)}
              disabled={busy()}
            />
          }
          items={[reconnectItem(), disconnectItem()]}
        />
      ))
      .exhaustive();

  const actions = (): JSX.Element =>
    props.leftover.kind === 'server' ? serverActions() : appActions();

  const status = (): IntegrationStatus =>
    match(props.leftover.status)
      .with('connected', () => 'connected' as const)
      .with('off', () => 'disconnected' as const)
      .with('action-required', 'not-connected', () => 'attention' as const)
      .exhaustive();

  const statusLabel = () =>
    match(props.leftover.status)
      .with('not-connected', () => t('settingsIntegrations.notConnected'))
      .with('action-required', () =>
        props.leftover.kind === 'server'
          ? t('settingsIntegrations.signInRequired')
          : t('settingsIntegrations.reconnectRequired')
      )
      .with('connected', () =>
        props.leftover.kind === 'app' && props.leftover.needsMoreAccess
          ? 'More access needed'
          : undefined
      )
      .otherwise(() => undefined);

  const row = (): JSX.Element =>
    match(props.leftover)
      .with({ kind: 'server' }, (item) => (
        <IntegrationListRow
          icon={<PlugIcon />}
          name={item.title}
          kind="mcp"
          description={item.subtitle}
          categories={leftoverCategories(item)}
          status={status()}
          statusLabel={statusLabel()}
          muted={status() === 'disconnected'}
        >
          {actions()}
        </IntegrationListRow>
      ))
      .with({ kind: 'app' }, (item) => (
        <IntegrationListRow
          icon={<ConnectedAppIcon appSlug={item.appSlug} class="size-5" />}
          name={item.title}
          kind="mcp"
          description={t('settingsIntegrations.agentsCanUseApp')}
          categories={leftoverCategories(item)}
          status={status()}
          statusLabel={statusLabel()}
          muted={status() === 'disconnected'}
        >
          {actions()}
        </IntegrationListRow>
      ))
      .exhaustive();

  return (
    <>
      {row()}
      <DisconnectConfirmDialog
        request={disconnect()}
        onClose={() => setDisconnect(null)}
      />
      <Dialog
        open={renaming()}
        onOpenChange={(open) => !open && setRenaming(false)}
        position="center"
        visibleScrim
        class="w-100"
      >
        <Panel depth={2} class="rounded-xl">
          <Panel.Header class="px-6">
            <span class="text-ink text-sm font-semibold">
              {t('common.rename')}
            </span>
          </Panel.Header>
          <Panel.Body class="p-6 flex flex-col gap-5">
            <label class="flex flex-col gap-1.5">
              <span class="text-xs text-ink-muted">
                {t('settingsIntegrations.name')}
              </span>
              <input
                type="text"
                class="settings-input w-full"
                value={nameDraft()}
                onInput={(e) => setNameDraft(e.currentTarget.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') saveRename();
                  if (e.key === 'Escape') setRenaming(false);
                }}
              />
            </label>
            <div class="flex justify-end gap-2">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setRenaming(false)}
              >
                {t('common.cancel')}
              </Button>
              <Button
                variant="secondary"
                size="sm"
                disabled={!nameDraft().trim() || update.isPending}
                onClick={saveRename}
              >
                {update.isPending
                  ? t('settingsIntegrations.saving')
                  : t('settingsIntegrations.save')}
              </Button>
            </div>
          </Panel.Body>
        </Panel>
      </Dialog>
    </>
  );
}
