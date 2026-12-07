import { t } from '@app/lib/i18n';
import { McpSetupCards } from '@core/component/AI/component/McpSetupCards';
import { Show } from 'solid-js';
import { SettingsPage, SettingsSection } from './primitives';

/**
 * The "MCP server" tab: setup instructions for pointing other agents and MCP
 * clients (Claude Code, Codex, IDEs, ...) at Macro's own MCP server. Managing
 * Macro's outbound connectors lives on the Integrations tab (see
 * `Integrations.tsx`). Self-hosted clients authenticate with an API key.
 */
export function Agent() {
  return (
    <SettingsPage
      title={t('settingsCredentials.mcpServer')}
      description={t('settingsCredentials.mcpDescription')}
    >
      <SettingsSection title={t('settingsCredentials.connectClient')}>
        <Show when={import.meta.env.MODE === 'selfhost'}>
          <p class="text-sm text-ink-muted">
            {t('workspaceAdmin.mcpApiKeyHint')}
          </p>
        </Show>
        <McpSetupCards class="max-w-none" />
      </SettingsSection>
    </SettingsPage>
  );
}
