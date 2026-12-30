import type { Pool } from 'pg';
import { z } from 'zod';
import { type Database, transaction } from './database.ts';
import { RequestError } from './errors.ts';
import type { Identity } from './identity.ts';

export const permissions = [
  'quotes',
  'stock',
  'forecast',
  'discounts',
  'manage',
] as const;
export type Permission = (typeof permissions)[number];
export type Permissions = Record<Permission, boolean>;

export type Member = {
  userId: string;
  teamId: string;
  permissions: Permissions;
  /** A program is acting for this person. It drafts; people decide. */
  byAgent: boolean;
};

export type Person = {
  userId: string;
  hasCrmAccess: boolean;
  permissions: Permissions;
};

export type AccessChange = {
  userId: string;
  permission: Permission;
  granted: boolean;
  changedBy: string;
  changedAt: string;
};

export const permissionChangeSchema = z.strictObject({
  userId: z.string().min(1).max(320),
  permission: z.enum(permissions),
  granted: z.boolean(),
});
export type PermissionChange = z.infer<typeof permissionChangeSchema>;

const shownChanges = 20;

// A current teammate who can sign in. Nobody else may read, or be granted,
// anything here. Team admins always have CRM access.
const activePeople = `
  FROM team_user membership
  JOIN "User" account ON account.id = membership.user_id
  LEFT JOIN workspace_sales.access access
    ON access.user_id = membership.user_id AND access.team_id = membership.team_id
  WHERE NOT account."isAgent" AND account."deactivatedAt" IS NULL
    AND NOT EXISTS (
      SELECT 1 FROM "BlockedEmail" blocked
      WHERE blocked.email IN (account.email, regexp_replace(account.email, '[+][^@]*@', '@'))
    )`;

const personColumns = `
  membership.user_id AS "userId",
  membership.team_id AS "teamId",
  (membership.crm_access OR membership.team_role <> 'member') AS "hasCrmAccess",
  COALESCE(access.quotes, false) AS quotes,
  COALESCE(access.stock, false) AS stock,
  COALESCE(access.forecast, false) AS forecast,
  COALESCE(access.discounts, false) AS discounts,
  COALESCE(access.manage, false) AS manage`;

type PersonRow = Permissions & {
  userId: string;
  teamId: string;
  hasCrmAccess: boolean;
};

function toPerson(row: PersonRow): Person {
  const { quotes, stock, forecast, discounts, manage } = row;
  return {
    userId: row.userId,
    hasCrmAccess: row.hasCrmAccess,
    permissions: { quotes, stock, forecast, discounts, manage },
  };
}

/** The caller's team and permissions as they stand now, never from the token. */
export async function readMember(
  db: Database,
  identity: Identity
): Promise<Member> {
  const { rows } = await db.query<PersonRow>(
    `SELECT ${personColumns} ${activePeople}
       AND membership.user_id = $1 AND account.macro_user_id = $2::uuid`,
    [identity.userId, identity.subject]
  );
  const row = rows[0];
  if (!row) throw new RequestError(403, 'no_team', 'Not an active teammate');

  const person = toPerson(row);
  // Quotes name companies and contacts, so they need the CRM as well.
  const quotes = person.permissions.quotes && person.hasCrmAccess;
  const discounts = person.permissions.discounts && quotes;
  return {
    userId: row.userId,
    teamId: row.teamId,
    permissions: { ...person.permissions, quotes, discounts },
    byAgent: identity.via !== 'browser',
  };
}

/** Finds whose API key has this hash. `readMember` decides what they may do. */
export async function findKeyOwner(
  db: Database,
  hash: Buffer
): Promise<Pick<Identity, 'userId' | 'subject'> | undefined> {
  const { rows } = await db.query<Pick<Identity, 'userId' | 'subject'>>(
    `SELECT account.id AS "userId", account.macro_user_id AS subject
     FROM "UserApiKey" api_key
     JOIN "User" account ON account.id = api_key.user_id
     WHERE api_key.hash = $1`,
    [hash]
  );
  return rows[0];
}

/** How a teammate is called, also after they have left. */
export async function readPersonName(
  db: Database,
  userId: string
): Promise<string> {
  const { rows } = await db.query<{ name: string; email: string }>(
    `SELECT concat_ws(' ', NULLIF(info.first_name, 'N/A'), NULLIF(info.last_name, 'N/A')) AS name,
            account.email
     FROM "User" account
     LEFT JOIN macro_user_info info ON info.macro_user_id = account.macro_user_id
     WHERE account.id = $1`,
    [userId]
  );
  return rows[0]?.name.trim() || rows[0]?.email || '';
}

/** Lets the member pass with any one of the permissions. */
export function requirePermission(
  member: Member,
  ...anyOf: Permission[]
): void {
  if (!anyOf.some((permission) => member.permissions[permission]))
    throw new RequestError(403, 'no_permission', `Needs ${anyOf.join(' or ')}`);
}

export async function listAccess(
  db: Database,
  teamId: string
): Promise<{ people: Person[]; changes: AccessChange[] }> {
  const people = await db.query<PersonRow>(
    `SELECT ${personColumns} ${activePeople} AND membership.team_id = $1
     ORDER BY membership.user_id`,
    [teamId]
  );
  const changes = await db.query<
    Omit<AccessChange, 'changedAt'> & { changedAt: Date }
  >(
    `SELECT user_id AS "userId", permission, granted,
            changed_by AS "changedBy", changed_at AS "changedAt"
     FROM workspace_sales.access_changes
     WHERE team_id = $1 ORDER BY id DESC LIMIT ${shownChanges}`,
    [teamId]
  );
  return {
    people: people.rows.map(toPerson),
    changes: changes.rows.map((row) => ({
      ...row,
      changedAt: row.changedAt.toISOString(),
    })),
  };
}

/** Turns one permission on or off. Repeating a change does nothing. */
export async function changePermission(
  pool: Pool,
  identity: Identity,
  change: PermissionChange
): Promise<{ people: Person[]; changes: AccessChange[] }> {
  return transaction(pool, async (client) => {
    const actor = await readMember(client, identity);
    // One change at a time per team, or two managers could each remove the
    // other and leave nobody. Read the actor again once the lock is held.
    await client.query(
      'SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',
      [`workspace_sales.access:${actor.teamId}`]
    );
    requirePermission(await readMember(client, identity), 'manage');

    const before = await listAccess(client, actor.teamId);
    const person = before.people.find(
      (entry) => entry.userId === change.userId
    );
    if (!person)
      throw new RequestError(404, 'unknown_person', 'Not an active teammate');
    if (person.permissions[change.permission] === change.granted) return before;

    const managers = before.people.filter((entry) => entry.permissions.manage);
    if (
      change.permission === 'manage' &&
      !change.granted &&
      managers.length === 1
    )
      throw new RequestError(
        409,
        'last_manager',
        'Someone must be able to manage access'
      );
    if (
      change.permission === 'quotes' &&
      change.granted &&
      !person.hasCrmAccess
    )
      throw new RequestError(409, 'needs_crm', 'Quotes need CRM access');

    await storePermissions(client, actor.teamId, actor.userId, change.userId, [
      [change.permission, change.granted],
    ]);
    return listAccess(client, actor.teamId);
  });
}

async function storePermissions(
  db: Database,
  teamId: string,
  changedBy: string,
  userId: string,
  changes: [Permission, boolean][]
): Promise<void> {
  for (const [permission, granted] of changes) {
    // `permission` is one of the fixed column names above.
    await db.query(
      `INSERT INTO workspace_sales.access (user_id, team_id, ${permission})
       VALUES ($1, $2, $3)
       ON CONFLICT (user_id, team_id) DO UPDATE SET ${permission} = EXCLUDED.${permission}`,
      [userId, teamId, granted]
    );
    await db.query(
      `INSERT INTO workspace_sales.access_changes
         (team_id, user_id, permission, granted, changed_by)
       VALUES ($1, $2, $3, $4, $5)`,
      [teamId, userId, permission, granted, changedBy]
    );
  }
}

/**
 * Operator only: gives every current admin all permissions, so a new
 * installation has someone who can hand them out. Refused once anyone manages
 * access; from then on people decide it in the app.
 */
export async function grantAdmins(pool: Pool): Promise<number> {
  return transaction(pool, async (client) => {
    const teamId = await soleTeam(client);
    await client.query(
      'SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',
      [`workspace_sales.access:${teamId}`]
    );
    const { people } = await listAccess(client, teamId);
    if (people.some((person) => person.permissions.manage))
      throw new Error('Someone already manages access. Change it in the app.');

    const { rows } = await client.query<{ userId: string }>(
      `SELECT membership.user_id AS "userId" ${activePeople}
         AND membership.team_id = $1 AND membership.team_role <> 'member'`,
      [teamId]
    );
    if (rows.length === 0) throw new Error('The team has no admin');
    for (const { userId } of rows)
      await storePermissions(
        client,
        teamId,
        'operator',
        userId,
        permissions.map((name) => [name, true])
      );
    return rows.length;
  });
}

/** A self-hosted workspace has one company team. Never guess between several. */
export async function soleTeam(db: Database): Promise<string> {
  const { rows } = await db.query<{ teamId: string }>(
    `SELECT DISTINCT membership.team_id AS "teamId" ${activePeople} LIMIT 2`
  );
  const [team, other] = rows;
  if (!team || other) throw new Error('Expected exactly one team');
  return team.teamId;
}
