// Messages for one teammate, in a private channel only they are in. The
// channel and the bot that writes there are made with the first message.
import type { App } from '../app.ts';
import { MacroError } from '../macro.ts';

const context = (teamId: string, userId: string) =>
  `personal-channel:${teamId}:${userId}`;

/** Gone, or the bot may no longer write there. */
const goneCodes = ['http_401', 'http_403', 'http_404', 'http_410'];

async function findChannel(app: App, teamId: string, userId: string) {
  const { rows } = await app.pool.query<{
    channelId: string;
    sealedToken: Buffer | null;
  }>(
    `SELECT channel_id AS "channelId", sealed_token AS "sealedToken"
     FROM workspace_sales.personal_channels WHERE team_id = $1 AND user_id = $2`,
    [teamId, userId]
  );
  return rows[0];
}

async function addBot(
  app: App,
  teamId: string,
  userId: string,
  channelId: string,
  name: string
): Promise<string> {
  const token = await app.macro.createChannelBot(userId, channelId, name);
  await app.pool.query(
    `UPDATE workspace_sales.personal_channels SET sealed_token = $3
     WHERE team_id = $1 AND user_id = $2`,
    [teamId, userId, app.secrets.seal(token, context(teamId, userId))]
  );
  return token;
}

/** Someone who deletes the channel gets a new one with the next try. */
export async function postToPerson(
  app: App,
  teamId: string,
  userId: string,
  name: string,
  content: string
): Promise<void> {
  const known = await findChannel(app, teamId, userId);
  const channelId =
    known?.channelId ?? (await app.macro.createPrivateChannel(userId, name));
  // Kept before the bot exists, so a retry never adds another channel.
  if (!known)
    await app.pool.query(
      `INSERT INTO workspace_sales.personal_channels (team_id, user_id, channel_id)
       VALUES ($1, $2, $3)
       ON CONFLICT (team_id, user_id) DO UPDATE
         SET channel_id = EXCLUDED.channel_id, sealed_token = NULL`,
      [teamId, userId, channelId]
    );

  try {
    const token = known?.sealedToken
      ? app.secrets.open(known.sealedToken, context(teamId, userId))
      : await addBot(app, teamId, userId, channelId, name);
    await app.macro.postMessage(channelId, token, content);
  } catch (error) {
    if (error instanceof MacroError && goneCodes.includes(error.code))
      await app.pool.query(
        `DELETE FROM workspace_sales.personal_channels
         WHERE team_id = $1 AND user_id = $2 AND channel_id = $3`,
        [teamId, userId, channelId]
      );
    throw error;
  }
}
