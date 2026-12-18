import {
  jsonObject,
  languageChoice,
  onlyFields,
  RequestError,
} from './http.mjs';
import { employeeMailLink, removeCalendar } from './calendar-connection.mjs';
import { assertPrimary, transaction } from './macrodb.mjs';
import { primaryProfile, profileKey } from './profile.mjs';

const isAdmin = (role) => role === 'admin' || role === 'owner';

export async function currentTeam(db, userId) {
  // The owner and member tables each enforce one team, but not across both
  // tables. Require them to agree about ownership before using either.
  const { rows } = await db.query(
    `WITH teams AS (
       SELECT team_id FROM team_user WHERE user_id = $1
       UNION
       SELECT id FROM team WHERE owner_id = $1
     )
     SELECT t.id, t.name, t.slug, t.owner_id, t.enterprise,
            t.default_link_share, t.language, t.prevent_completing_blocked_tasks,
            TRUE AS crm_enabled, member.team_role AS viewer_role
     FROM teams
     JOIN team t ON t.id = teams.team_id
     LEFT JOIN team_user member ON member.team_id = t.id AND member.user_id = $1`,
    [userId],
  );
  if (rows.length === 0) return null;

  const [{ viewer_role: role, ...team }] = rows;
  if (
    rows.length !== 1 ||
    !role ||
    (role === 'owner') !== (team.owner_id === userId)
  ) {
    throw new RequestError(409, 'Inconsistent team membership');
  }
  // These fields describe effective admission policy. Self-host never admits
  // by domain and always requires an admin to invite, regardless of old flags.
  return {
    team: { ...team, auto_join_domain: null, allow_non_admin_invites: false },
    role,
  };
}

export async function getUserTeams({ reader, profile }) {
  return transaction(
    reader,
    async (db) => {
      await assertPrimary(db, profile);
      const current = await currentTeam(db, profile.id);
      return [200, current ? [current.team] : []];
    },
    { readOnly: true },
  );
}

export async function getTeam({ reader, profile }) {
  return transaction(
    reader,
    async (db) => {
      await assertPrimary(db, profile);
      const current = await currentTeam(db, profile.id);
      if (!current) return [204];

      const { team } = current;
      const { rows } = await db.query(
        `SELECT user_id, team_id, team_role AS role, plan, (crm_access OR team_role <> 'member') AS crm_access
       FROM team_user WHERE team_id = $1 LIMIT 501`,
        [team.id],
      );
      if (rows.length > 500)
        throw new RequestError(422, 'Team roster exceeds the supported size');

      const members = [];
      const access = [];
      for (const { crm_access, ...member } of rows) {
        access.push([member.user_id, crm_access]);
        members.push({ ...member, role: isAdmin(member.role) ? 'admin' : member.role });
      }
      return [
        200,
        { team, members, crm_member_access: Object.fromEntries(access) },
      ];
    },
    { readOnly: true },
  );
}

export function teamName(value) {
  const name = typeof value === 'string' ? value.trim() : '';
  if (!name || name.length > 50 || /\p{Cc}/u.test(name)) {
    throw new RequestError(400, 'Invalid team name');
  }
  return name;
}

export function assertTeamAdmin(current, expectedId) {
  if (!isAdmin(current?.role))
    throw new RequestError(403, 'Team administrator required');
  if (expectedId && expectedId !== current.team.id) {
    throw new RequestError(409, 'The requested team is not the current team');
  }
}

export async function lockTeam(db, id) {
  const {
    rows: [team],
  } = await db.query(
    `SELECT id, owner_id, enterprise, paying, subscription_id
     FROM team WHERE id = $1 FOR UPDATE`,
    [id],
  );
  if (!team) throw new RequestError(404, 'Team not found');
  return team;
}

export async function lockAdminTeam(db, profile, expectedId) {
  const current = await currentTeam(db, profile.id);
  assertTeamAdmin(current, expectedId);
  const team = await lockTeam(db, current.team.id);

  // The team lock serializes our mutations. Recheck after waiting and lock
  // the actor's membership against direct role changes and deletions too.
  await assertPrimary(db, profile);
  const {
    rows: [membership],
  } = await db.query(
    `SELECT team_role AS role FROM team_user
     WHERE user_id = $1 AND team_id = $2 FOR SHARE`,
    [profile.id, team.id],
  );
  const role = membership?.role;
  assertTeamAdmin({ team, role }, expectedId);
  if ((role === 'owner') !== (team.owner_id === profile.id)) {
    throw new RequestError(409, 'Inconsistent team ownership');
  }
  return { team, role };
}

// Call only under lockAdminTeam. Self-removal and self-demotion are
// forbidden, so the actor is always a surviving, verified administrator.
export async function handOffOwner(db, profile, team, targetId) {
  if (targetId !== team.owner_id) return;
  if (targetId === profile.id)
    throw new RequestError(403, 'Cannot remove yourself');
  try {
    await db.query(
      'SELECT workspace_employees.take_ownership($1,$2,$3,$4,$5)',
      [...profileKey(profile), team.id, targetId],
    );
  } catch (error) {
    if (error.code === 'WA409' || error.code === 'WA403')
      throw new RequestError(409, 'Team ownership changed');
    throw error;
  }
}

export async function removeTeamMember({
  writer,
  profile,
  targetId,
  calendar,
  disconnectMail,
}) {
  let userId;
  try {
    userId = decodeURIComponent(targetId);
  } catch {
    throw new RequestError(400, 'Invalid member id');
  }
  if (
    !/^macro\|[^@]+@[^@]+$/.test(userId) ||
    userId.length > 320 ||
    /[\p{Cc}\s]/u.test(userId)
  ) {
    throw new RequestError(400, 'Invalid member id');
  }

  // The function rechecks this team, the caller's authority and the target
  // under the team lock, so a membership change in between fails with 409.
  const current = await currentTeam(writer, profile.id);
  if (!current) throw new RequestError(403, 'Cannot remove this team member');
  try {
    await transaction(writer, async (db) => {
      const { team } = await lockAdminTeam(db, profile, current.team.id);
      await handOffOwner(db, profile, team, userId);
      // An admin-saved connection belongs to this team. Find its calendar
      // first: the removal cascades to the saved row. The calendar service
      // forgets the password before the removal commits, so a failure keeps
      // the membership and the admin can retry.
      const linkId = calendar
        ? await employeeCalendarLink(db, current.team.id, userId)
        : undefined;
      await db.query(
        'SELECT workspace_auth.remove_team_member($1, $2, $3, $4, $5)',
        [...profileKey(profile), current.team.id, userId],
      );
      if (linkId) await removeCalendar(calendar, linkId);
    });
  } catch (error) {
    if (error.code === 'WA403')
      throw new RequestError(403, 'Cannot remove this team member');
    if (error.code === 'WA404')
      throw new RequestError(404, 'Team member not found');
    if (error.code === 'WA409')
      throw new RequestError(409, 'Team membership or seat state has changed');
    if (error.code === 'WA422')
      throw new RequestError(422, 'Team removal requires an unbilled team');
    throw error;
  }
  // The removal also deleted any saved mailbox connection; stop its Mail.
  if (disconnectMail) await disconnectMail(userId);
  return [204];
}

export async function employeeCalendarLink(db, teamId, userId) {
  const { rowCount } = await db.query(
    `SELECT 1 FROM workspace_employees.account
     WHERE user_id = $1 AND team_id = $2 AND provider IS NOT NULL`,
    [userId, teamId],
  );
  return rowCount === 1 ? employeeMailLink(db, userId) : undefined;
}

export async function patchTeam({ req, writer, profile }) {
  const patch = await jsonObject(req, [
    'name',
    'slug',
    'language',
    'default_link_share',
    'user_role_updates',
    'member_crm_access',
  ]);
  if (!Object.keys(patch).length)
    throw new RequestError(400, 'Expected a team setting');
  if (patch.default_link_share === 'PUBLIC') {
    throw new RequestError(422, 'This team setting is not supported');
  }

  const name = 'name' in patch ? teamName(patch.name) : undefined;

  let slug;
  if ('slug' in patch) {
    // Match teams::normalize_team_slug without accepting non-ASCII letters.
    if (
      typeof patch.slug !== 'string' ||
      !/^[a-z_\t\n\f\r -]+$/i.test(patch.slug)
    ) {
      throw new RequestError(400, 'Invalid team slug');
    }
    slug = patch.slug
      .toUpperCase()
      .replace(/[_\s-]+/g, '_')
      .replace(/^_|_$/g, '');
    if (!slug || slug.length > 20)
      throw new RequestError(400, 'Invalid team slug');
  }

  const hasLanguage = 'language' in patch;
  const language = hasLanguage ? languageChoice(patch.language) : null;
  const hasLinkShare = 'default_link_share' in patch;
  const linkShare = patch.default_link_share ?? null;
  if (linkShare !== null && linkShare !== 'TEAM') {
    throw new RequestError(400, 'Invalid link sharing default');
  }

  const crm =
    'member_crm_access' in patch
      ? onlyFields(patch.member_crm_access, ['user_id', 'enabled'])
      : undefined;
  if (
    crm &&
    (typeof crm.enabled !== 'boolean' ||
      typeof crm.user_id !== 'string' ||
      !crm.user_id.startsWith('macro|') ||
      crm.user_id.length > 320 ||
      Object.keys(patch).length !== 1)
  ) {
    throw new RequestError(400, 'Expected one member CRM access change');
  }

  const roles = new Map();
  if ('user_role_updates' in patch) {
    const updates = patch.user_role_updates;
    if (
      !Array.isArray(updates) ||
      updates.length === 0 ||
      updates.length > 20
    ) {
      throw new RequestError(400, 'Expected up to 20 role updates');
    }
    for (const update of updates) {
      const { team_user_id: id, role } = onlyFields(update, [
        'team_user_id',
        'role',
      ]);
      if (
        typeof id !== 'string' ||
        id.length > 320 ||
        !id.startsWith('macro|') ||
        roles.has(id) ||
        (role !== 'member' && role !== 'admin')
      ) {
        throw new RequestError(400, 'Invalid team role update');
      }
      roles.set(id, role);
    }
  }

  return transaction(writer, async (db) => {
    const { team } = await lockAdminTeam(db, profile);
    if (crm) {
      const { rowCount } = await db.query(
        `UPDATE team_user member SET crm_access = $3
         WHERE team_id = $1 AND user_id = $2 AND team_role = 'member'
           AND user_id <> $4
           AND EXISTS (SELECT 1 ${primaryProfile} AND u.id = member.user_id)`,
        [team.id, crm.user_id, crm.enabled, team.owner_id],
      );
      if (rowCount !== 1)
        throw new RequestError(
          409,
          'CRM access can only be changed for a current ordinary member',
        );
    }
    if (roles.get(profile.id) === 'member')
      throw new RequestError(409, 'Cannot demote yourself');
    // Saving a batch can repeat an unchanged admin role, including the
    // technical owner's. Do not overwrite that binding with 'admin'.
    if (roles.get(team.owner_id) === 'admin') roles.delete(team.owner_id);
    if (roles.get(team.owner_id) === 'member') {
      roles.delete(profile.id);
      await handOffOwner(db, profile, team, team.owner_id);
    }
    if (roles.size) {
      const result = await db.query(
        `UPDATE team_user member
         SET team_role = change.role
         FROM unnest($2::text[], $3::team_role[]) AS change(id, role)
         WHERE member.team_id = $1 AND member.user_id = change.id
           AND member.team_role IN ('member', 'admin')
           AND NOT EXISTS (SELECT 1 FROM team WHERE owner_id = change.id OFFSET 0)
           AND EXISTS (SELECT 1 ${primaryProfile} AND u.id = change.id)`,
        [team.id, [...roles.keys()], [...roles.values()]],
      );
      if (result.rowCount !== roles.size) {
        throw new RequestError(
          409,
          'A role target is not an eligible member of this team',
        );
      }
    }
    if (
      name !== undefined ||
      slug !== undefined ||
      hasLanguage ||
      hasLinkShare
    ) {
      const { rowCount } = await db.query(
        `UPDATE team SET name = COALESCE($2, name), slug = COALESCE($3, slug),
           language = CASE WHEN $4 THEN $5 ELSE language END,
           default_link_share = CASE WHEN $6 THEN $7 ELSE default_link_share END
         WHERE id = $1`,
        [
          team.id,
          name ?? null,
          slug ?? null,
          hasLanguage,
          language,
          hasLinkShare,
          linkShare,
        ],
      );
      if (rowCount !== 1)
        throw new RequestError(409, 'Team settings were not saved');
    }
    return [204];
  });
}
