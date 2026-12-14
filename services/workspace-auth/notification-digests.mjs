// One private workspace-auth invocation per day. No HTTP entry point, hosted
// queue, message previews or relay credentials in the notification service.
import pg from 'pg';
import { uuidPattern, uuidSource } from './http.mjs';
import { normalizedAddress } from './invitations.mjs';
import { boundProfile } from './profile.mjs';
import { deliverOne, workspaceRelay } from './smtp.mjs';

// Upstream preferences are opt-outs. Absence of a preference isn't consent.
export function digestSubjects(env) {
  if (env.WORKSPACE_NOTIFICATION_DIGESTS !== 'true') return [];
  const subjects = (env.WORKSPACE_DIGEST_SUBJECTS ?? '')
    .split(',')
    .map((id) => id.trim().toLowerCase());
  if (subjects.length > 500 || subjects.some((id) => !uuidPattern.test(id)))
    throw new Error('Expected 1 to 500 opted-in root UUIDs');
  return [...new Set(subjects)];
}

// Use disjoint UTC days so even a reopened notification cannot appear twice.
// Bound work before joining live permissions. Only count channel events whose
// audience we can verify without reading metadata or resolving document access.
const claimDigest = `
  WITH recent AS MATERIALIZED (
    SELECT notification_id, state, created_at
    FROM user_notification
    WHERE user_id = $1 AND deleted_at IS NULL AND state <> 'done'
      AND created_at >= date_trunc('day', now() AT TIME ZONE 'UTC') - interval '1 day'
      AND created_at < date_trunc('day', now() AT TIME ZONE 'UTC')
    ORDER BY created_at DESC
    LIMIT 500
  ), total AS (
    SELECT count(*)::int AS unread
    FROM recent r
    JOIN notification n ON n.id = r.notification_id
    JOIN comms_channels c ON c.id = CASE
      WHEN n.event_item_id ~ '^${uuidSource}$' THEN n.event_item_id::uuid END
    JOIN team_user t ON t.user_id = $1
    LEFT JOIN user_channel_notification_setting cs
      ON cs.channel_id = c.id AND cs.user_id = $1
    WHERE r.state = 'unseen' AND n.publication_complete
      AND n.event_item_type = 'channel'
      AND n.notification_event_type IN ('channel_message_send', 'channel_message_reply',
                                        'channel_mention', 'channel_message_reaction')
      AND n.sender_id IS DISTINCT FROM $1
      -- Probe the unique membership for this channel. Joining participants
      -- directly can multiply the inbox by every channel the user belongs to.
      AND (
        SELECT p.joined_at FROM comms_channel_participants p
        WHERE p.channel_id = c.id AND p.user_id = $1 AND p.left_at IS NULL
      ) <= r.created_at AT TIME ZONE 'UTC'
      AND (c.team_id IS NULL OR c.team_id = t.team_id)
      AND NOT EXISTS (SELECT 1 FROM notification_withdrawal WHERE notification_id = n.id)
      AND NOT EXISTS (
        SELECT 1 FROM user_notification_type_preference
        WHERE user_id = $1 AND notification_event_type IN
          ('email-digest-notification', n.notification_event_type)
      )
      AND NOT EXISTS (
        SELECT 1 FROM user_notification_item_unsubscribe
        WHERE user_id = $1 AND item_id = n.event_item_id
          AND (snoozed_until IS NULL OR snoozed_until > now())
          AND NOT (mentions_only AND n.notification_event_type = 'channel_mention')
      )
      AND NOT (n.notification_event_type = ANY(coalesce(cs.disabled_event_types, '{}')))
      -- Section membership includes dynamic name rules. Without the upstream
      -- resolver, err on the side of skipping even an unrelated restriction.
      AND NOT EXISTS (
        SELECT 1 FROM user_channel_section_notification_setting s
        WHERE s.user_id = $1 AND (
          (s.muted AND (s.snoozed_until IS NULL OR s.snoozed_until > now())
            AND NOT coalesce(cs.section_mute_override, false))
          OR (cs.disabled_event_types IS NULL AND n.notification_event_type = ANY(s.disabled_event_types))
        )
      )
  ), claimed AS (
    INSERT INTO notification_email_sent (user_id, sent_at)
    SELECT u.id, now() AT TIME ZONE 'UTC' ${boundProfile}
      AND (SELECT unread FROM total) > 0
      AND NOT EXISTS (SELECT 1 FROM user_mute_notification WHERE user_id = $1)
      AND NOT EXISTS (SELECT 1 FROM notification_email_unsubscribe WHERE email = $3)
    ON CONFLICT (user_id) DO UPDATE SET sent_at = excluded.sent_at
      WHERE notification_email_sent.sent_at < date_trunc('day', excluded.sent_at)
    RETURNING user_id
  )
  SELECT unread FROM total CROSS JOIN claimed`;

export async function sendDigests({
  subjects,
  authDb,
  macroDb,
  relay,
  from,
  origin,
}) {
  if (new URL(origin).origin !== origin || !origin.startsWith('https://'))
    throw new Error('Expected a canonical HTTPS origin');

  const result = { accepted: 0, skipped: 0, failed: 0 };
  for (const subject of subjects) {
    try {
      const {
        rows: [login],
      } = await authDb.query(
        'SELECT email FROM "user" WHERE id = $1 AND "emailVerified"',
        [subject],
      );
      if (!login || normalizedAddress(login.email) !== login.email) {
        result.skipped++;
        continue;
      }

      // Pool.query commits before SMTP. A crash or uncertain SMTP outcome
      // costs this digest, never a second submission on retry or another pod.
      const {
        rows: [digest],
      } = await macroDb.query(claimDigest, [
        `macro|${login.email}`,
        subject,
        login.email,
      ]);
      if (!digest) {
        result.skipped++;
        continue;
      }
      await deliverOne(
        relay,
        from,
        login.email,
        'Workspace notification digest',
        `Unread channel notifications from yesterday (UTC): ${digest.unread}\n` +
          'This count covers your latest 500 pending inbox items for that day.\n\n' +
          `Open your inbox: ${origin}/app/notifications\n\n` +
          'To stop these emails, turn off Email digest in Settings > Notifications.',
      );
      result.accepted++;
    } catch {
      // Never log a relay or database error containing an address or secret.
      result.failed++;
    }
  }
  return result;
}

async function main(env) {
  const subjects = digestSubjects(env);
  if (!subjects.length) return;
  const from = env.WORKSPACE_SMTP_FROM;
  if (
    !from?.trim() ||
    !env.BETTER_AUTH_DATABASE_URL?.trim() ||
    !env.MACRO_DIGEST_DATABASE_URL?.trim()
  )
    throw new Error('Missing digest configuration');
  const relay = workspaceRelay(env.WORKSPACE_SMTP_URL);
  const pool = (connectionString) => {
    const db = new pg.Pool({
      connectionString,
      max: 1,
      connectionTimeoutMillis: 5000,
      statement_timeout: 5000,
    });
    db.on('error', () => console.error('Digest database connection lost'));
    return db;
  };
  const authDb = pool(env.BETTER_AUTH_DATABASE_URL);
  const macroDb = pool(env.MACRO_DIGEST_DATABASE_URL);
  try {
    const result = await sendDigests({
      subjects,
      authDb,
      macroDb,
      relay,
      from,
      origin: env.BETTER_AUTH_URL,
    });
    console.log('Workspace notification digests', result);
    if (result.failed) process.exitCode = 1;
  } finally {
    relay.close();
    await Promise.all([authDb.end(), macroDb.end()]);
  }
}

if (import.meta.main) {
  main(process.env).catch(() => {
    console.error('Workspace notification digest job failed');
    process.exitCode = 1;
  });
}
