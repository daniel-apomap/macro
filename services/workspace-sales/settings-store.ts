import { z } from 'zod';
import type { Database } from './database.ts';
import { RequestError } from './errors.ts';
import type { Secrets } from './secrets.ts';
import {
  defaultSettings,
  type Settings,
  settingsSchema,
} from './shared/settings.ts';

export type StoredSettings = {
  /** 0 until the first save. */
  revision: number;
  settings: Settings;
};

export const settingsChangeSchema = z.strictObject({
  baseRevision: z.int().min(0),
  settings: settingsSchema,
});
export type SettingsChange = z.infer<typeof settingsChangeSchema>;

// Drop retired company fields when reading previously saved settings.
const storedSettingsSchema = settingsSchema.extend({
  company: settingsSchema.shape.company.strip(),
});

export async function readSettings(
  db: Database,
  teamId: string
): Promise<StoredSettings> {
  const { rows } = await db.query<{ revision: number; settings: unknown }>(
    'SELECT revision, settings FROM workspace_sales.settings WHERE team_id = $1',
    [teamId]
  );
  const row = rows[0];
  return row
    ? {
        revision: row.revision,
        settings: storedSettingsSchema.parse(row.settings),
      }
    : { revision: 0, settings: defaultSettings };
}

export async function saveSettings(
  db: Database,
  teamId: string,
  savedBy: string,
  change: SettingsChange
): Promise<StoredSettings> {
  const { rowCount } = await db.query(
    change.baseRevision === 0
      ? `INSERT INTO workspace_sales.settings (team_id, revision, settings, updated_by)
         VALUES ($1, $2::integer + 1, $3::jsonb, $4) ON CONFLICT (team_id) DO NOTHING`
      : `UPDATE workspace_sales.settings
         SET revision = revision + 1, settings = $3::jsonb, updated_by = $4, updated_at = now()
         WHERE team_id = $1 AND revision = $2::integer`,
    [teamId, change.baseRevision, JSON.stringify(change.settings), savedBy]
  );
  if (rowCount !== 1)
    throw new RequestError(
      409,
      'settings_changed',
      'Someone else saved the settings'
    );
  return readSettings(db, teamId);
}

export type Logo = { mediaType: 'image/png' | 'image/jpeg'; content: Buffer };

const logoLimit = 512 * 1024;

export const logoSchema = z.strictObject({
  /** Base64. */
  content: z.base64().max(Math.ceil((logoLimit * 4) / 3) + 4),
});

/** Goes by the content: a name or declared type can be wrong. */
function mediaTypeOf(content: Buffer): Logo['mediaType'] {
  if (content.subarray(0, 8).toString('hex') === '89504e470d0a1a0a')
    return 'image/png';
  if (content.subarray(0, 3).toString('hex') === 'ffd8ff') return 'image/jpeg';
  throw new RequestError(400, 'wrong_image', 'Expected a PNG or JPEG image');
}

export async function readLogo(
  db: Database,
  teamId: string
): Promise<Logo | undefined> {
  const { rows } = await db.query<Logo>(
    `SELECT media_type AS "mediaType", content
     FROM workspace_sales.logos WHERE team_id = $1`,
    [teamId]
  );
  return rows[0];
}

export async function saveLogo(
  db: Database,
  teamId: string,
  savedBy: string,
  base64: string
): Promise<void> {
  const content = Buffer.from(base64, 'base64');
  if (content.length === 0 || content.length > logoLimit)
    throw new RequestError(400, 'wrong_image', 'Expected at most 512 KB');
  await db.query(
    `INSERT INTO workspace_sales.logos (team_id, media_type, content, updated_by)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (team_id) DO UPDATE SET media_type = EXCLUDED.media_type,
       content = EXCLUDED.content, updated_by = EXCLUDED.updated_by, updated_at = now()`,
    [teamId, mediaTypeOf(content), content, savedBy]
  );
}

export const removeLogo = (db: Database, teamId: string) =>
  db.query('DELETE FROM workspace_sales.logos WHERE team_id = $1', [teamId]);

/** Credentials by service. Only this file turns them into text again. */
export const connectionSchemas = {
  channel: z.strictObject({ channelId: z.uuid(), token: z.string().min(1) }),
  dhl: z.strictObject({
    apiKey: z.string().trim().min(1).max(500),
    apiSecret: z.string().trim().min(1).max(500),
    user: z.string().trim().min(1).max(200),
    password: z.string().min(1).max(500),
  }),
  stripe: z.strictObject({ key: z.string().trim().min(1).max(500) }),
  mollie: z.strictObject({ key: z.string().trim().min(1).max(500) }),
};
export type Provider = keyof typeof connectionSchemas;
export type Connection<P extends Provider> = z.infer<
  (typeof connectionSchemas)[P]
>;

const sealContext = (teamId: string, provider: Provider) =>
  `connection:${teamId}:${provider}`;

export async function readConnection<P extends Provider>(
  db: Database,
  secrets: Secrets,
  teamId: string,
  provider: P
): Promise<Connection<P> | undefined> {
  const { rows } = await db.query<{ sealed: Buffer }>(
    'SELECT sealed FROM workspace_sales.connections WHERE team_id = $1 AND provider = $2',
    [teamId, provider]
  );
  const row = rows[0];
  if (!row) return undefined;
  const plain = secrets.open(row.sealed, sealContext(teamId, provider));
  return connectionSchemas[provider].parse(JSON.parse(plain)) as Connection<P>;
}

export async function saveConnection<P extends Provider>(
  db: Database,
  secrets: Secrets,
  teamId: string,
  savedBy: string,
  provider: P,
  connection: Connection<P>
): Promise<void> {
  await db.query(
    `INSERT INTO workspace_sales.connections (team_id, provider, sealed, updated_by)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (team_id, provider) DO UPDATE SET sealed = EXCLUDED.sealed,
       updated_by = EXCLUDED.updated_by, updated_at = now()`,
    [
      teamId,
      provider,
      secrets.seal(JSON.stringify(connection), sealContext(teamId, provider)),
      savedBy,
    ]
  );
}

export const removeConnection = (
  db: Database,
  teamId: string,
  provider: Provider
) =>
  db.query(
    'DELETE FROM workspace_sales.connections WHERE team_id = $1 AND provider = $2',
    [teamId, provider]
  );

/** Which services have credentials, never the credentials. */
export async function listConnections(
  db: Database,
  teamId: string
): Promise<Provider[]> {
  const { rows } = await db.query<{ provider: Provider }>(
    'SELECT provider FROM workspace_sales.connections WHERE team_id = $1 ORDER BY provider',
    [teamId]
  );
  return rows.map((row) => row.provider);
}
