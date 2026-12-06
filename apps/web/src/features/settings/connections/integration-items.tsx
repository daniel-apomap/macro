import { SlackImport } from '@app/features/slack-import/slack-import';
import { t } from '@app/lib/i18n';
import { toast } from '@core/component/Toast/Toast';
import { ConnectorIcon } from '@core/connectors/ConnectorIcon';
import { createConnectAction } from '@core/connectors/connect-action';
import { ENABLE_EMAIL } from '@core/constant/featureFlags';
import { useEmailLinks } from '@core/email-link';
import { BetaBadge } from '@core/email-link/BetaBadge';
import { workspaceManagedConnections } from '@core/email-link/workspace-managed';
import { fireAndForget } from '@core/util/fireAndForget';
import { openExternalUrl } from '@core/util/url';
import ClaudeIcon from '@icon/claude-color.svg';
import GmailIcon from '@icon/gmail-color.svg';
import OutlookIcon from '@icon/outlook-color.svg';
import DesktopIcon from '@icon/system/regular/desktop.svg';
import EnvelopeIcon from '@icon/system/regular/envelope.svg?component-solid';
import {
  useImapAvailable,
  useOutlookAvailable,
} from '@queries/auth/outlook-link';
import {
  GITHUB_CONNECTOR_KEY,
  useRemoveConnectorMutation,
} from '@queries/connectors';
import { useUserTeamsQuery } from '@queries/team/teams';
import type { Team as TeamSummary } from '@service-auth/generated/schemas/team';
import type { Link as EmailLink } from '@service-email/generated/schemas/link';
import { SyncStatus } from '@service-email/generated/schemas/syncStatus';
import { type Accessor, Match, Show, Switch } from 'solid-js';
import { match } from 'ts-pattern';
import {
  GRANOLA_APP_SLUG,
  GRANOLA_ICON_URL,
} from '../../granola-connect/core/granola';
import { createGranolaConnection } from '../../granola-connect/primitives/create-granola-connection';
import { useConnectInbox } from '../Email';
import { GITHUB_APP_INSTALL_URL, useGithubAccountLink } from '../GitHub';
import { ConnectAction } from '../integration-ui';
import { useTeamViewer } from '../Team';
import { ConnectionRowActions } from './connection-more';
import { ImportAction } from './import-action';
import type { IntegrationItem, IntegrationStatus } from './integrations-list';
import {
  type CapabilityStatus,
  type ConnectionsModel,
  CURATED_AI,
  type CuratedAiProvider,
  capabilityFor,
} from './model';
import { providerIcon } from './provider-meta';
import { useConnectionsView } from './view-state';

export type IntegrationItemHosts = {
  onOpenEmailSettings: () => void;
  onOpenMacroMcp: () => void;
  /** Absent when the Runtimes page is unavailable. */
  onOpenLocalAgents?: () => void;
};

function integrationStatus(status: CapabilityStatus): IntegrationStatus {
  return match(status)
    .with('connected', () => 'connected' as const)
    .with('off', () => 'disconnected' as const)
    .with('action-required', () => 'attention' as const)
    .with('not-connected', () => 'available' as const)
    .exhaustive();
}

function agentToolStatus(
  model: Accessor<ConnectionsModel>,
  provider: CuratedAiProvider
): IntegrationStatus {
  return integrationStatus(
    capabilityFor(model(), provider)?.status ?? 'not-connected'
  );
}

const CONNECT_LABELS = {
  GMAIL: 'settingsIntegrations.connectGoogle',
  OUTLOOK: 'settingsIntegrations.connectOutlook',
  IMAP: 'settingsIntegrations.connectImap',
} as const satisfies Record<EmailLink['provider'], string>;

function emailItem(
  provider: EmailLink['provider'],
  links: Accessor<EmailLink[]>,
  actions: IntegrationItem['Actions']
): IntegrationItem {
  const details = {
    GMAIL: {
      id: 'gmail',
      name: 'Gmail',
      icon: <GmailIcon />,
      descriptionKey: 'settingsIntegrations.gmailSync' as const,
    },
    OUTLOOK: {
      id: 'outlook',
      name: 'Outlook',
      icon: <OutlookIcon />,
      descriptionKey: 'settingsIntegrations.outlookSync' as const,
    },
    IMAP: {
      id: 'imap',
      name: 'IMAP / SMTP',
      icon: <EnvelopeIcon />,
      descriptionKey: 'settingsIntegrations.imapSync' as const,
    },
  }[provider];
  return {
    id: details.id,
    name: details.name,
    badge: provider === 'GMAIL' ? undefined : <BetaBadge />,
    kind: 'native',
    icon: details.icon,
    get description() {
      if (links().length > 0)
        return links()
          .map((link) => link.email_address)
          .join(', ');
      return t(details.descriptionKey);
    },
    categories: provider === 'IMAP' ? ['Email'] : ['Email', 'Calendar'],
    get status() {
      if (
        links().some(
          (link) =>
            link.needs_reauth ||
            link.sync_status === SyncStatus.MAILBOX_UNAVAILABLE
        )
      )
        return 'attention';
      return links().length > 0 ? 'connected' : 'available';
    },
    get statusLabel() {
      return links().length > 1 ? `${links().length} accounts` : undefined;
    },
    Actions: actions,
  };
}

/**
 * Gmail and Outlook, one row per provider; accounts are managed in Email
 * settings. Outlook shows when the server offers it to this user, or to manage
 * Outlook inboxes already connected.
 */
export function useEmailItems(
  hosts: IntegrationItemHosts
): Accessor<IntegrationItem[]> {
  if (workspaceManagedConnections) return () => [];
  const { query } = useEmailLinks();
  const connectInbox = useConnectInbox();
  const outlookOffered = useOutlookAvailable();
  const imapOffered = useImapAvailable();
  const links = () => (query.isSuccess ? query.data.links : []);
  const linksFor = (provider: EmailLink['provider']) =>
    links().filter((link) => link.provider === provider);
  const actionsFor = (provider: EmailLink['provider']) => () => (
    <>
      <Show
        when={
          provider === 'GMAIL' ||
          (provider === 'OUTLOOK' && outlookOffered()) ||
          (provider === 'IMAP' && imapOffered())
        }
      >
        <ConnectAction
          label={
            linksFor(provider).length > 0
              ? t('settingsIntegrations.addAccount')
              : t('settingsIntegrations.connect')
          }
          ariaLabel={t(CONNECT_LABELS[provider])}
          onClick={() => connectInbox(provider)}
        />
      </Show>
      <Show when={linksFor(provider).length > 0}>
        <ConnectAction
          label={t('settingsIntegrations.manage')}
          variant="neutral"
          onClick={hosts.onOpenEmailSettings}
        />
      </Show>
    </>
  );
  if (!ENABLE_EMAIL) return () => [];
  const gmail = emailItem(
    'GMAIL',
    () => linksFor('GMAIL'),
    actionsFor('GMAIL')
  );
  const outlook = emailItem(
    'OUTLOOK',
    () => linksFor('OUTLOOK'),
    actionsFor('OUTLOOK')
  );
  const imap = emailItem('IMAP', () => linksFor('IMAP'), actionsFor('IMAP'));
  return () => {
    const items = [gmail];
    if (outlookOffered() || linksFor('OUTLOOK').length) items.push(outlook);
    if (imapOffered() || linksFor('IMAP').length) items.push(imap);
    return items;
  };
}

/**
 * One GitHub row for the account link (pull requests, reviews, repositories)
 * and the agent tools, which are managed from its menu. Whether GitHub is
 * connected is the connectors list's answer: for someone on Macro Connect a
 * linked account does not count. The link supplies only the username and
 * the GitHub App setup.
 */
export function useGithubItem(
  model: Accessor<ConnectionsModel>
): IntegrationItem {
  const link = useGithubAccountLink();
  const view = useConnectionsView();
  const remove = useRemoveConnectorMutation();
  const capability = () => capabilityFor(model(), 'github');
  const status = () => agentToolStatus(model, 'github');
  const { connect, busy } = createConnectAction({
    key: () => GITHUB_CONNECTOR_KEY,
    name: () => 'GitHub',
  });
  const startConnect = () => fireAndForget(connect(), 'github-settings');
  const disconnect = () =>
    remove.mutate(
      { key: GITHUB_CONNECTOR_KEY },
      {
        onError: () =>
          toast.failure(t('settingsIntegrations.githubDisconnectFailed')),
      }
    );

  function Actions() {
    return (
      <Switch
        fallback={
          <ConnectAction
            label={t('settingsIntegrations.connect')}
            ariaLabel={t('settingsIntegrations.githubConnect')}
            onClick={startConnect}
            loading={busy()}
          />
        }
      >
        <Match
          when={
            capability()?.status === 'connected' ||
            capability()?.status === 'off'
          }
        >
          <ConnectionRowActions
            items={[
              ...(link.linked()
                ? [
                    {
                      label: t('settingsIntegrations.githubConfigure'),
                      icon: 'external' as const,
                      onSelect: () => openExternalUrl(GITHUB_APP_INSTALL_URL),
                    },
                  ]
                : []),
              {
                label: t('settingsIntegrations.categoryTools'),
                icon: 'settings',
                onSelect: () => view.openProvider('github'),
              },
              {
                label: t('settingsIntegrations.disconnect'),
                icon: 'disconnect',
                danger: true,
                disabled: remove.isPending,
                onSelect: disconnect,
              },
            ]}
          />
        </Match>
        <Match when={capability()?.status === 'action-required'}>
          {/* Disconnect stays here: reconnecting as a different GitHub
              account is refused until the dead link is removed. */}
          <ConnectionRowActions
            primary={
              <ConnectAction
                label={t('settingsIntegrations.reconnect')}
                ariaLabel={t('settingsIntegrations.githubReconnect')}
                onClick={startConnect}
                loading={busy()}
              />
            }
            items={[
              {
                label: t('settingsIntegrations.disconnect'),
                icon: 'disconnect',
                danger: true,
                disabled: remove.isPending,
                onSelect: disconnect,
              },
            ]}
          />
        </Match>
      </Switch>
    );
  }

  return {
    id: 'github',
    name: 'GitHub',
    kind: 'native',
    icon: providerIcon('github'),
    get description() {
      const summary = t('settingsIntegrations.githubSummary');
      const username = link.username();
      return username ? `@${username} · ${summary}` : summary;
    },
    categories: ['Code', 'Agent tools'],
    get status() {
      return status();
    },
    get statusLabel() {
      return capability()?.status === 'action-required'
        ? t('settingsIntegrations.reconnectRequired')
        : undefined;
    },
    Actions,
  };
}

/**
 * Slack export import for team admins, else the agent-led channel import
 * when it is `offered`.
 */
function SlackImportAction(props: { offered: boolean }) {
  const teams = useUserTeamsQuery();
  const team = () => (teams.isSuccess ? teams.data[0] : undefined);
  return (
    <Show
      when={team()}
      keyed
      fallback={<OfferedSlackImport offered={props.offered} />}
    >
      {(found) => <TeamSlackImport team={found} offered={props.offered} />}
    </Show>
  );
}

function OfferedSlackImport(props: { offered: boolean }) {
  return (
    <Show when={props.offered}>
      <ImportAction appSlug="slack" name="Slack" />
    </Show>
  );
}

function TeamSlackImport(props: { team: TeamSummary; offered: boolean }) {
  const { isAdminOrOwner } = useTeamViewer(() => props.team);
  return (
    <Show
      when={isAdminOrOwner()}
      fallback={<OfferedSlackImport offered={props.offered} />}
    >
      <SlackImport
        teamId={props.team.id}
        isAdmin
        trigger={(onOpen) => (
          <ConnectAction
            label={t('settingsIntegrations.import')}
            variant="neutral"
            ariaLabel={t('settingsIntegrations.importSlack')}
            onClick={() => {
              const active = document.activeElement;
              if (active instanceof HTMLButtonElement) onOpen(active);
            }}
          />
        )}
      />
    </Show>
  );
}

const AGENT_PROVIDER_CATEGORIES: Record<CuratedAiProvider, string[]> = {
  github: ['Code', 'Agent tools'],
  linear: ['Tasks', 'Agent tools'],
  notion: ['Docs', 'Agent tools'],
  slack: ['Chat', 'Agent tools'],
};

/** Slack, Linear and Notion: agent tools with Macro's importer beside them. */
export function useAgentProviderItem(
  model: Accessor<ConnectionsModel>,
  provider: Exclude<CuratedAiProvider, 'github'>
): IntegrationItem {
  const view = useConnectionsView();
  const name = CURATED_AI[provider].title;
  const status = () => agentToolStatus(model, provider);
  // Before connecting, Import connects first; after, the connection must
  // provide what the import reads.
  const importOffered = () =>
    status() === 'available' ||
    (capabilityFor(model(), provider)?.importAvailable ?? false);

  function Actions() {
    return (
      <>
        <Show
          when={provider === 'slack'}
          fallback={
            <Show when={importOffered()}>
              <ImportAction appSlug={provider} name={name} />
            </Show>
          }
        >
          <SlackImportAction offered={importOffered()} />
        </Show>
        <ConnectAction
          label={
            status() === 'available'
              ? t('settingsIntegrations.connect')
              : t('settingsIntegrations.manage')
          }
          variant={status() === 'available' ? 'connect' : 'neutral'}
          ariaLabel={
            status() === 'available'
              ? t('settingsIntegrations.connectNamed', { app: name })
              : t('settingsIntegrations.manageNamed', { app: name })
          }
          onClick={() => view.openProvider(provider)}
        />
      </>
    );
  }

  return {
    id: provider,
    name,
    kind: 'mcp',
    icon: providerIcon(provider),
    get description() {
      return CURATED_AI[provider].outcome;
    },
    categories: AGENT_PROVIDER_CATEGORIES[provider],
    get status() {
      return status();
    },
    Actions,
  };
}

export function useGranolaItem(): IntegrationItem {
  const granola = createGranolaConnection();

  function Actions() {
    return (
      <Switch>
        <Match when={granola.status() === 'connected'}>
          <ConnectAction
            label={t('settingsIntegrations.disconnect')}
            variant="danger"
            onClick={() =>
              fireAndForget(granola.disconnect(), 'granola-settings')
            }
            disabled={granola.disconnecting()}
          />
        </Match>
        <Match when={granola.status() === 'disabled'}>
          <ConnectAction
            label={t('settingsIntegrations.resume')}
            onClick={() => fireAndForget(granola.connect(), 'granola-settings')}
            loading={granola.connecting()}
          />
        </Match>
        <Match
          when={
            granola.status() === 'available' ||
            granola.status() === 'needs-reauth'
          }
        >
          <ConnectAction
            label={t('settingsIntegrations.connect')}
            ariaLabel={t('settingsIntegrations.granolaConnect')}
            onClick={() => fireAndForget(granola.connect(), 'granola-settings')}
            loading={granola.connecting()}
          />
        </Match>
      </Switch>
    );
  }

  return {
    id: 'granola',
    name: 'Granola',
    kind: 'native',
    icon: (
      <ConnectorIcon
        appSlug={GRANOLA_APP_SLUG}
        iconUrl={GRANOLA_ICON_URL}
        class="size-5"
      />
    ),
    get description() {
      return t('settingsIntegrations.granolaDescription');
    },
    categories: ['Meetings'],
    get status(): IntegrationStatus {
      const status = granola.status();
      if (status === 'connected') return 'connected';
      if (status === 'disabled') return 'disconnected';
      if (status === 'needs-reauth') return 'attention';
      return 'available';
    },
    get statusLabel() {
      return match(granola.status())
        .with('disabled', () => t('settingsIntegrations.paused'))
        .with('needs-reauth', () => t('settingsIntegrations.reconnectRequired'))
        .with('connected', () =>
          granola.syncs() ? undefined : t('settingsIntegrations.granolaNoSync')
        )
        .otherwise(() => undefined);
    },
    Actions,
  };
}

/** Macro MCP setup for AI apps, and local coding agents when available. */
export function aiAppItems(hosts: IntegrationItemHosts): IntegrationItem[] {
  const items: IntegrationItem[] = [
    {
      id: 'macro-mcp',
      get name() {
        return t('settingsIntegrations.aiAppList');
      },
      target: 'Claude Code, Codex, and ChatGPT',
      kind: 'mcp',
      icon: <ClaudeIcon />,
      get description() {
        return t('settingsIntegrations.aiAppDescription');
      },
      categories: ['AI apps'],
      status: 'available',
      Actions: () => (
        <ConnectAction
          label={t('settingsIntegrations.setUp')}
          variant="neutral"
          ariaLabel={t('settingsIntegrations.setUpAi')}
          onClick={hosts.onOpenMacroMcp}
        />
      ),
    },
  ];
  const openLocal = hosts.onOpenLocalAgents;
  if (openLocal) {
    items.push({
      id: 'local-agents',
      get name() {
        return t('settingsIntegrations.localAgents');
      },
      target: 'Coding agents on your computer',
      kind: 'native',
      icon: <DesktopIcon />,
      get description() {
        return t('settingsIntegrations.localAgentsDescription');
      },
      categories: ['AI apps'],
      status: 'available',
      Actions: () => (
        <ConnectAction
          label={t('settingsIntegrations.setUp')}
          variant="neutral"
          ariaLabel={t('settingsIntegrations.setUpLocal')}
          onClick={openLocal}
        />
      ),
    });
  }
  return items;
}
