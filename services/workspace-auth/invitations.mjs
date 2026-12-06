import { randomUUID } from 'node:crypto';
import {
  isSameOriginFetch,
  jsonObject,
  onlyFields,
  queryFields,
  RequestError,
  uuidPattern,
} from './http.mjs';
import { assertPrimary, transaction } from './macrodb.mjs';
import { boundProfile, primaryProfile, profileKey } from './profile.mjs';
import {
  assertTeamAdmin,
  currentTeam,
  lockAdminTeam,
  lockTeam,
} from './team.mjs';

const maxPending = 100;
const inviteFields = `id, team_id, email, team_role, invited_by, is_agent,
  created_at AT TIME ZONE 'UTC' AS created_at,
  last_sent_at AT TIME ZONE 'UTC' AS last_sent_at`;
const humanInvite = "team_role = 'member' AND NOT is_agent";
const activeInvite =
  "last_sent_at > (statement_timestamp() AT TIME ZONE 'UTC') - INTERVAL '7 days'";

function expectedTeam(value) {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string' || !uuidPattern.test(value)) {
    throw new RequestError(400, 'Invalid team id');
  }
  return value.toLowerCase();
}

export function requireUnbilledTeam(team) {
  if (team.enterprise || team.paying || team.subscription_id !== null) {
    throw new RequestError(
      422,
      'Invitations to billed or enterprise teams are not supported',
    );
  }
}

export function normalizedAddress(value) {
  if (typeof value !== 'string')
    throw new RequestError(400, 'Invalid invitation address');
  const address = value.trim().toLowerCase();
  const [local, domain, extra] = address.split('@');
  // Accept a single unquoted address, never a Nodemailer list, display name,
  // domain literal or header. No DNS lookup is made by the app.
  const atom = /^[a-z0-9!#$%&'*+/=?^_`{|}~-]+$/;
  const label = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
  if (
    !local ||
    !domain ||
    extra !== undefined ||
    address.length > 254 ||
    local.length > 64 ||
    !local.split('.').every((part) => atom.test(part)) ||
    !domain.includes('.') ||
    !domain.split('.').every((part) => label.test(part))
  ) {
    throw new RequestError(400, 'Invalid invitation address');
  }
  return address;
}

function checkListSize(rows) {
  if (rows.length > maxPending) {
    throw new RequestError(
      422,
      'Pending invitations exceed the supported size',
    );
  }
}

export async function getTeamInvites({ profile, reader, url }) {
  const { team_id: proposedTeam } = queryFields(url, ['team_id']);
  const teamId = expectedTeam(proposedTeam);
  return transaction(
    reader,
    async (db) => {
      await assertPrimary(db, profile);
      const current = await currentTeam(db, profile.id);
      assertTeamAdmin(current, teamId);

      const { rows } = await db.query(
        `SELECT ${inviteFields} FROM team_invite WHERE team_id = $1 LIMIT ${maxPending + 1}`,
        [current.team.id],
      );
      checkListSize(rows);
      return [200, { invites: rows }];
    },
    { readOnly: true },
  );
}

export async function getUserInvites({ profile, reader }) {
  return transaction(
    reader,
    async (db) => {
      await assertPrimary(db, profile);
      // Narrow the email's index range before filtering unsupported and expired
      // invitations. Do not silently hide valid invites on oversized imports.
      const { rows } = await db.query(
        `SELECT ${inviteFields}, (${humanInvite} AND ${activeInvite}) AS available
       FROM (SELECT id, team_id, email, team_role, invited_by, is_agent, created_at, last_sent_at
             FROM team_invite WHERE email = $1 LIMIT ${maxPending + 1}) pending`,
        [profile.email],
      );
      checkListSize(rows);
      return [
        200,
        {
          invites: rows
            .filter((invite) => invite.available)
            .map(({ available, ...invite }) => invite),
        },
      ];
    },
    { readOnly: true },
  );
}

export async function inviteToTeam({
  req,
  profile,
  writer,
  deliverInvite,
  origin,
}) {
  const body = await jsonObject(req, ['invites', 'is_agent', 'team_id']);
  if (body.is_agent !== undefined && body.is_agent !== false) {
    throw new RequestError(422, 'Only human invitations are supported');
  }
  if (
    !Array.isArray(body.invites) ||
    !body.invites.length ||
    body.invites.length > 10
  ) {
    throw new RequestError(400, 'Expected between 1 and 10 invitations');
  }
  const choices = new Map();
  for (const entry of body.invites) {
    const { email, crm_access: access } = onlyFields(entry, [
      'email',
      'crm_access',
    ]);
    const address = normalizedAddress(email);
    if (access !== undefined && typeof access !== 'boolean')
      throw new RequestError(400, 'Invalid CRM access choice');
    if (choices.has(address) && choices.get(address) !== access)
      throw new RequestError(400, 'Conflicting permissions for an address');
    choices.set(address, access);
  }
  const emails = [...choices.keys()];
  const teamId = expectedTeam(body.team_id);

  const invites = await transaction(writer, async (db) => {
    const { team } = await lockAdminTeam(db, profile, teamId);
    requireUnbilledTeam(team);

    const present = await db.query(
      `SELECT 1 FROM team_user WHERE user_id = ANY($1::text[]) AND team_id = $2 LIMIT 1`,
      [emails.map((email) => `macro|${email}`), team.id],
    );
    if (present.rowCount)
      throw new RequestError(409, 'A recipient is already on this team');

    const { rows: pending } = await db.query(
      `SELECT email FROM team_invite WHERE team_id = $1 LIMIT ${maxPending + 1}`,
      [team.id],
    );
    const pendingEmails = new Set(pending.map(({ email }) => email));
    if (
      pending.length +
        emails.filter((email) => !pendingEmails.has(email)).length >
      maxPending
    ) {
      throw new RequestError(422, 'Too many pending invitations');
    }
    // A resend carries only the address. Distinguish an omitted choice from
    // an explicit false so resending cannot change someone's permissions.
    const { rows } = await db.query(
      `INSERT INTO team_invite (id, team_id, email, invited_by, created_at, last_sent_at, workspace_crm_access)
       SELECT input.id, $1, input.email, $2, now() AT TIME ZONE 'UTC', now() AT TIME ZONE 'UTC', input.access
       FROM unnest($3::uuid[], $4::text[], $5::boolean[]) AS input(id, email, access)
       ON CONFLICT (email, team_id) DO UPDATE SET
         last_sent_at = EXCLUDED.last_sent_at, invited_by = EXCLUDED.invited_by,
         workspace_crm_access = CASE WHEN EXCLUDED.email = ANY($6::text[])
           THEN EXCLUDED.workspace_crm_access ELSE team_invite.workspace_crm_access END
       WHERE team_invite.team_role = 'member' AND NOT team_invite.is_agent
         AND team_invite.last_sent_at <= EXCLUDED.last_sent_at - INTERVAL '5 minutes'
       RETURNING id, email`,
      [
        team.id,
        profile.id,
        emails.map(() => randomUUID()),
        emails,
        emails.map((email) => choices.get(email) === true),
        emails.filter((email) => choices.get(email) !== undefined),
      ],
    );
    if (rows.length !== emails.length) {
      throw new RequestError(
        409,
        'An invitation is unsupported or was attempted in the last five minutes',
      );
    }
    return rows;
  });

  // The invitation is usable before SMTP begins. Never hold a database lock
  // across SMTP, erase a usable invite on an ambiguous failure, or return 2xx
  // unless the relay accepted every requested message.
  const results = await Promise.allSettled(
    invites.map(async ({ id, email }) => {
      const link = new URL('/app/team-invite', origin);
      link.searchParams.set('id', id);
      await deliverInvite(email, link.href);
    }),
  );
  if (results.some(({ status }) => status === 'rejected')) {
    throw new RequestError(
      502,
      'The relay did not confirm every invitation. Use the pending invitations to resend.',
    );
  }
  return [200, {}];
}

export async function cancelInvite({ profile, writer, inviteId }) {
  return transaction(writer, async (db) => {
    const { team } = await lockAdminTeam(db, profile);
    const { rowCount } = await db.query(
      `DELETE FROM team_invite WHERE id = $1 AND team_id = $2`,
      [inviteId, team.id],
    );
    if (!rowCount) throw new RequestError(404, 'Invitation not found');
    return [204];
  });
}

export async function declineInvite({ profile, writer, inviteId }) {
  const { rowCount } = await writer.query(
    `DELETE FROM team_invite WHERE id = $4 AND email = $3 AND ${humanInvite}
       AND EXISTS (SELECT 1 ${boundProfile})`,
    [...profileKey(profile), inviteId],
  );
  if (!rowCount) throw new RequestError(404, 'Invitation not found');
  return [204];
}

export async function acceptInvite({ req, origin, profile, writer, inviteId }) {
  // The existing client accepts by GET. Lax cookies also ride cross-site
  // navigations, so origin absence, links, embeds and missing Fetch Metadata
  // are not enough. Only the app's same-origin fetch may change membership.
  if (!isSameOriginFetch(req, origin)) {
    throw new RequestError(
      403,
      'Invitation acceptance requires a same-origin fetch',
    );
  }
  return transaction(writer, async (db) => {
    const {
      rows: [invite],
    } = await db.query(
      `SELECT team_id FROM team_invite
       WHERE id = $1 AND email = $2 AND ${humanInvite} AND ${activeInvite}`,
      [inviteId, profile.email],
    );
    if (!invite) throw new RequestError(404, 'Invitation not found');
    const team = await lockTeam(db, invite.team_id);
    await assertPrimary(db, profile);
    requireUnbilledTeam(team);
    if (await currentTeam(db, profile.id))
      throw new RequestError(409, 'You already belong to a team');

    const {
      rows: [consumed],
    } = await db.query(
      `DELETE FROM team_invite WHERE id = $1 AND email = $2 AND team_id = $3
       AND ${humanInvite} AND ${activeInvite}
       RETURNING invited_by, workspace_crm_access`,
      [inviteId, profile.email, team.id],
    );
    if (!consumed) throw new RequestError(404, 'Invitation not found');

    const inviter = await db.query(
      `SELECT 1 FROM team_user member WHERE user_id = $1 AND team_id = $2
         AND team_role IN ('admin', 'owner') AND (team_role = 'owner') = (user_id = $3)
         AND EXISTS (SELECT 1 ${primaryProfile} AND u.id = $1)
       FOR SHARE`,
      [consumed.invited_by, team.id, team.owner_id],
    );
    if (inviter.rowCount !== 1)
      throw new RequestError(
        409,
        'The invitation needs a current team administrator to resend it',
      );

    await addTeamMembership(
      db,
      team,
      profile.id,
      'member',
      consumed.workspace_crm_access,
    );
    return [204];
  });
}

export async function addTeamMembership(db, team, userId, role, crmAccess) {
  const roster = await db.query(
    'SELECT 1 FROM team_user WHERE team_id = $1 LIMIT 500',
    [team.id],
  );
  if (roster.rowCount >= 500)
    throw new RequestError(422, 'Team has reached the supported size');
  const added = await db.query(
    `INSERT INTO team_user (user_id, team_id, team_role, crm_access) VALUES ($1, $2, $3, $4)
       ON CONFLICT (user_id) DO NOTHING`,
    [userId, team.id, role, crmAccess],
  );
  if (added.rowCount !== 1)
    throw new RequestError(409, 'You already belong to a team');

  await db.query('UPDATE team SET seat_count = seat_count + 1 WHERE id = $1', [
    team.id,
  ]);

  // Follow the team's existing channel policy, in the same transaction as
  // the membership and invite consumption. Do not join opt-in channels.
  const { rows: channels } = await db.query(
    'SELECT id, auto_join_team FROM comms_channels WHERE team_id = $1 LIMIT 501',
    [team.id],
  );
  if (channels.length > 500)
    throw new RequestError(422, 'Team channel list exceeds the supported size');
  const autoJoin = channels.filter((channel) => channel.auto_join_team);
  if (autoJoin.length) {
    await db.query(
      `INSERT INTO comms_channel_participants (channel_id, user_id, role)
         SELECT id, $2, 'member' FROM unnest($1::uuid[]) AS channels(id)
         ON CONFLICT (channel_id, user_id) DO UPDATE
         SET role = EXCLUDED.role, joined_at = now(), left_at = NULL
         WHERE comms_channel_participants.left_at IS NOT NULL`,
      [autoJoin.map(({ id }) => id), userId],
    );
  }
}
