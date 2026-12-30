import type { z } from 'zod';
import { requirePermission } from './access.ts';
import type { App } from './app.ts';
import { RequestError } from './errors.ts';
import { checkMailbox, MacroError } from './macro.ts';
import { type Call, parseBody, type Route } from './router.ts';
import {
  type Connection,
  connectionSchemas,
  listConnections,
  logoSchema,
  readConnection,
  readLogo,
  readSettings,
  removeConnection,
  removeLogo,
  saveConnection,
  saveLogo,
  saveSettings,
  settingsChangeSchema,
} from './settings-store.ts';
import type { SettingsAnswer } from './shared/api.ts';
import { DhlError } from './shipping/dhl.ts';
import { dhlAccountOf, dhlRefusal } from './stock/orders.ts';

async function settingsOf(app: App, teamId: string): Promise<SettingsAnswer> {
  return {
    ...(await readSettings(app.pool, teamId)),
    hasLogo: (await readLogo(app.pool, teamId)) !== undefined,
    connections: await listConnections(app.pool, teamId),
    canSendMail: app.macro.canSendMail,
  };
}

const forManagers =
  (run: Route['run']): Route['run'] =>
  async (call: Call) => {
    requirePermission(call.member, 'manage');
    return run(call);
  };

/** Gives the chosen channel a bot of its own, which posts for the team. */
async function connectChannel({ app, member }: Call, channelId: string | null) {
  const { pool, secrets, macro } = app;
  const current = await readConnection(pool, secrets, member.teamId, 'channel');
  if (current?.channelId === channelId) return;
  if (channelId === null) {
    if (current) await removeConnection(pool, member.teamId, 'channel');
    return;
  }
  try {
    const { settings } = await readSettings(pool, member.teamId);
    const name = settings.quotes.language === 'de' ? 'Vertrieb' : 'Sales';
    const token = await macro.createChannelBot(member.userId, channelId, name);
    await saveConnection(
      pool,
      secrets,
      member.teamId,
      member.userId,
      'channel',
      {
        channelId,
        token,
      }
    );
  } catch (error) {
    if (!(error instanceof MacroError)) throw error;
    throw new RequestError(502, 'channel_failed', 'The channel cannot be used');
  }
}

/** For credentials people type in. The channel's come from `connectChannel`. */
function connectionRoutes<P extends 'dhl' | 'stripe' | 'mollie'>(
  provider: P
): Route[] {
  const path = `/sales/connections/${provider}`;
  // The table pairs each provider with its schema; indexing loses the pairing.
  const schema = connectionSchemas[provider] as unknown as z.ZodType<
    Connection<P>
  >;
  return [
    {
      method: 'PUT',
      path,
      by: 'person',
      run: forManagers(async ({ app, member, body }) => {
        await saveConnection(
          app.pool,
          app.secrets,
          member.teamId,
          member.userId,
          provider,
          parseBody(schema, body)
        );
        return settingsOf(app, member.teamId);
      }),
    },
    {
      method: 'DELETE',
      path,
      by: 'person',
      run: forManagers(async ({ app, member }) => {
        await removeConnection(app.pool, member.teamId, provider);
        return settingsOf(app, member.teamId);
      }),
    },
  ];
}

export const settingsRoutes: Route[] = [
  {
    method: 'GET',
    path: '/sales/settings',
    by: 'person, script or agent',
    run: async ({ app, member }) => {
      requirePermission(member, 'quotes', 'stock', 'forecast', 'manage');
      return settingsOf(app, member.teamId);
    },
  },
  {
    method: 'PUT',
    path: '/sales/settings',
    by: 'person',
    run: forManagers(async (call) => {
      const { app, member, body } = call;
      const change = parseBody(settingsChangeSchema, body);
      const { revision, settings } = await readSettings(
        app.pool,
        member.teamId
      );
      if (revision !== change.baseRevision)
        throw new RequestError(409, 'settings_changed', 'Someone else saved');
      const { mailbox } = change.settings;
      if (
        mailbox &&
        (mailbox.id !== settings.mailbox?.id ||
          mailbox.email !== settings.mailbox.email)
      )
        await checkMailbox(app.macro, member.userId, mailbox);
      await connectChannel(call, change.settings.channel?.id ?? null);
      await saveSettings(app.pool, member.teamId, member.userId, change);
      return settingsOf(app, member.teamId);
    }),
  },
  {
    method: 'GET',
    path: '/sales/mailboxes',
    by: 'person',
    run: forManagers(async ({ app, member }) => {
      try {
        return { mailboxes: await app.macro.mailboxes(member.userId) };
      } catch (error) {
        if (!(error instanceof MacroError)) throw error;
        throw new RequestError(
          502,
          'mailbox_unavailable',
          'Mailboxes unavailable'
        );
      }
    }),
  },
  {
    method: 'GET',
    path: '/sales/pipelines',
    by: 'person',
    run: forManagers(async ({ app, member }) => {
      try {
        return { pipelines: await app.macro.listPipelines(member.userId) };
      } catch (error) {
        if (!(error instanceof MacroError)) throw error;
        throw new RequestError(502, 'crm_failed', 'The CRM did not answer');
      }
    }),
  },
  {
    method: 'GET',
    path: '/sales/logo',
    by: 'person',
    run: async ({ app, member }) => {
      requirePermission(member, 'quotes', 'manage');
      const logo = await readLogo(app.pool, member.teamId);
      if (!logo) throw new RequestError(404, 'no_logo', 'No logo');
      return new Response(new Uint8Array(logo.content), {
        headers: {
          'content-type': logo.mediaType,
          'cache-control': 'no-store',
        },
      });
    },
  },
  {
    method: 'PUT',
    path: '/sales/logo',
    by: 'person',
    run: forManagers(async ({ app, member, body }) => {
      const { content } = parseBody(logoSchema, body);
      await saveLogo(app.pool, member.teamId, member.userId, content);
      return settingsOf(app, member.teamId);
    }),
  },
  {
    method: 'DELETE',
    path: '/sales/logo',
    by: 'person',
    run: forManagers(async ({ app, member }) => {
      await removeLogo(app.pool, member.teamId);
      return settingsOf(app, member.teamId);
    }),
  },
  {
    // Asks DHL whether account, contract and sender are right. Nothing is
    // created: the parcel goes from the company to itself.
    method: 'POST',
    path: '/sales/connections/dhl/check',
    by: 'person',
    run: forManagers(async ({ app, member }) => {
      const { settings } = await readSettings(app.pool, member.teamId);
      const { company } = settings;
      const account = dhlAccountOf(
        settings,
        await readConnection(app.pool, app.secrets, member.teamId, 'dhl')
      );
      if (!account) return {};
      try {
        await app.dhl.check(account, {
          reference: 'CONNECTION-CHECK',
          sender: company,
          recipient: { ...company, company: company.name, contact: '' },
          size: { length: 25, width: 18, height: 10 },
          weight: 1000,
        });
      } catch (error) {
        if (error instanceof DhlError) throw dhlRefusal(error);
        throw error;
      }
      return {};
    }),
  },
  ...connectionRoutes('dhl'),
  ...connectionRoutes('stripe'),
  ...connectionRoutes('mollie'),
];
