import { t } from '@app/lib/i18n';
import { connectFailureMessage } from '@core/connectors/connect-failure';
import { fireAndForget } from '@core/util/fireAndForget';
import { appConnectorKey, connectConnector } from '@queries/connectors';
import { Button } from '@ui';
import { createSignal, onCleanup, onMount, Show } from 'solid-js';
import { SettingsPage } from '../../primitives';
import { SlackChannelImportCard } from './SlackChannelImportCard';

/** Continue through authorization into channel selection. */
export function SlackChannelImportFlow(props: {
  connected: boolean;
  onBack(): void;
}) {
  const [authorized, setAuthorized] = createSignal(false);
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal<string>();
  let disposed = false;
  onCleanup(() => {
    disposed = true;
  });

  async function connect() {
    if (busy()) return;
    setBusy(true);
    setError(undefined);
    try {
      const outcome = await connectConnector({
        key: appConnectorKey('slack'),
      });
      if (disposed) return;
      if (outcome === 'connected') setAuthorized(true);
    } catch (error) {
      if (!disposed)
        setError(
          connectFailureMessage(
            { error, key: appConnectorKey('slack'), name: 'Slack' },
            'Could not connect Slack. Please try again.'
          )
        );
    } finally {
      if (!disposed) setBusy(false);
    }
  }
  onMount(() => {
    if (!props.connected) fireAndForget(connect(), 'slack-import');
  });

  return (
    <SettingsPage
      title={t('settingsIntegrations.slackNoHistory')}
      description={t('settingsIntegrations.slackNoHistoryDescription')}
      onBack={props.onBack}
      backLabel={t('settingsIntegrations.slackConnections')}
    >
      <Show
        when={props.connected || authorized()}
        fallback={
          <div class="space-y-3 text-sm text-ink-muted">
            <p>{t('settingsIntegrations.slackAccountRequired')}</p>
            <Show when={error()}>
              {(message) => (
                <p role="alert" class="text-failure">
                  {message()}
                </p>
              )}
            </Show>
            <Button
              variant="primary"
              disabled={busy()}
              onClick={() => fireAndForget(connect(), 'slack-import')}
            >
              {busy()
                ? t('settingsIntegrations.slackConnecting')
                : t('settingsIntegrations.slackConnectContinue')}
            </Button>
          </div>
        }
      >
        <SlackChannelImportCard autoDiscover />
      </Show>
    </SettingsPage>
  );
}
