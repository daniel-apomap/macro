import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { getMigrations } from 'better-auth/db/migration';
import pg from 'pg';
import { authOptions, workspaceAuth } from '../auth.mjs';
import { enroll } from '../profile.mjs';

const origin = 'https://workspace.example.test';
const path = '/auth/team';
const migrations = new URL(
  '../../../crates/macro_db_client/migrations/',
  import.meta.url
);
const migrationFiles = readdirSync(migrations);
const bootstrapMigration = migrationFiles.find((file) =>
  file.endsWith('_add_workspace_team_bootstrap.sql')
);
const removalMigration = migrationFiles.find((file) =>
  file.endsWith('_remove_workspace_team_member.sql')
);

async function addPrimary(db, email) {
  const subject = randomUUID();
  const id = `macro|${email}`;
  await db.query('INSERT INTO macro_user (id, email) VALUES ($1, $2)', [
    subject,
    email,
  ]);
  await db.query(
    'INSERT INTO "User" (id, email, macro_user_id) VALUES ($1, $2, $3)',
    [id, email, subject]
  );
  await db.query(
    'INSERT INTO macro_user_email_verification VALUES ($1, $2, true)',
    [subject, email]
  );
  return { id, subject };
}

async function workspace(t, {
  beforeMigration,
  deliverInvite = async () => {
    throw new Error('Relay unavailable');
  },
} = {}) {
  const connectionString = process.env.TEST_DATABASE_URL;
  assert.ok(connectionString, 'set TEST_DATABASE_URL to disposable PostgreSQL');
  assert.ok(bootstrapMigration, 'expected the MacroDB bootstrap migration');
  assert.ok(removalMigration, 'expected the MacroDB team removal migration');
  const testDatabase = `bootstrap_${randomBytes(6).toString('hex')}`;
  const readerRole = `${testDatabase}_reader`;
  const writerRole = `${testDatabase}_writer`;
  const admin = new pg.Pool({ connectionString });
  const pools = [];
  let created = false;
  t.after(async () => {
    await Promise.all(pools.map((pool) => pool.end()));
    try {
      if (created) await admin.query(`DROP DATABASE ${testDatabase}`);
      await admin.query(`DROP ROLE IF EXISTS ${readerRole}, ${writerRole}`);
    } finally {
      await admin.end();
    }
  });
  // The production function qualifies its schemas. Use a fresh database
  // rather than changing the schema of the database the test was pointed at.
  await admin.query(`CREATE DATABASE ${testDatabase} TEMPLATE template0`);
  created = true;
  const url = new URL(connectionString);
  url.pathname = `/${testDatabase}`;
  const pool = (options, roleUrl = url) => {
    const db = new pg.Pool({
      connectionString: roleUrl.href,
      options,
      statement_timeout: 5000,
    });
    pools.push(db);
    return db;
  };
  const db = pool('-c search_path=public');
  const authDb = pool('-c search_path=otp');
  await db.query('CREATE SCHEMA otp');
  await db.query(
    readFileSync(new URL('./fixtures.sql', import.meta.url), 'utf8')
  );
  const migrationSql = readFileSync(new URL(bootstrapMigration, migrations), 'utf8');
  const removalSql = readFileSync(new URL(removalMigration, migrations), 'utf8');
  async function loginRole(role) {
    const password = randomBytes(32).toString('hex');
    await db.query(
      `CREATE ROLE ${role} LOGIN NOINHERIT PASSWORD '${password}'`
    );
    const roleUrl = new URL(url);
    roleUrl.searchParams.delete('user');
    roleUrl.searchParams.delete('password');
    roleUrl.username = role;
    roleUrl.password = password;
    return pool('-c search_path=public', roleUrl);
  }
  const reader = await loginRole(readerRole);
  const writer = await loginRole(writerRole);
  for (const file of [
    '20261001131042_channel_agents.sql',
    '20261001135138_direct_agent_membership_invariant.sql',
  ]) {
    await db.query(readFileSync(new URL(file, migrations), 'utf8'));
  }
  await beforeMigration?.({ db, migrationSql, readerRole, writerRole });
  await db.query(migrationSql);
  await db.query(removalSql);
  await db.query(
    readFileSync(
      new URL(
        '20261130125856_restrict_direct_agent_participant_trigger.sql',
        migrations
      ),
      'utf8'
    )
  );

  function provision() {
    const cliUrl = new URL(url);
    const password =
      cliUrl.searchParams.get('password') ??
      decodeURIComponent(cliUrl.password);
    cliUrl.password = '';
    cliUrl.searchParams.delete('password');
    const result = spawnSync(
      'psql',
      [
        '-X',
        '-w',
        '-d',
        cliUrl.href,
        '-v',
        `profile_role=${readerRole}`,
        '-v',
        `settings_role=${writerRole}`,
        '-f',
        fileURLToPath(new URL('../grants.sql', import.meta.url)),
      ],
      {
        env: { ...process.env, ...(password ? { PGPASSWORD: password } : {}) },
        encoding: 'utf8',
        timeout: 15_000,
      }
    );
    if (result.error) throw result.error;
    return result;
  }
  const granted = provision();
  assert.equal(granted.status, 0, granted.stderr);
  assert.equal(
    (await reader.query('SELECT current_user')).rows[0].current_user,
    readerRole
  );
  assert.equal(
    (await writer.query('SELECT current_user')).rows[0].current_user,
    writerRole
  );

  const inbox = new Map();
  const config = {
    origin,
    authDb,
    macroDb: reader,
    settingsDb: writer,
    tenant: 'workspace',
    audience: 'workspace-api',
    sessionSecret: randomBytes(32).toString('hex'),
    accessSecret: randomBytes(32).toString('hex'),
    deliver: async (email, code) => {
      inbox.set(email, code);
    },
    deliverInvite,
  };
  await (await getMigrations(authOptions(config))).runMigrations();
  const handle = workspaceAuth(config);
  let browserNumber = 0;
  function browser() {
    const peer = `127.0.0.${++browserNumber}`;
    const cookies = new Map();
    async function request(route, method = 'GET', body, extraHeaders) {
      const headers = new Headers({
        origin,
        cookie: [...cookies]
          .map(([key, value]) => `${key}=${value}`)
          .join('; '),
        'content-type': 'application/json',
      });
      for (const [key, value] of Object.entries(extraHeaders ?? {})) {
        if (value == null) headers.delete(key);
        else headers.set(key, value);
      }
      const response = await handle(
        new Request(origin + route, {
          method,
          headers,
          body: body === undefined ? undefined : JSON.stringify(body),
        }),
        peer
      );
      for (const cookie of response.headers.getSetCookie()) {
        const item = cookie.split(';')[0];
        const eq = item.indexOf('=');
        cookies.set(item.slice(0, eq), item.slice(eq + 1));
      }
      return response;
    }
    return { request, cookies };
  }

  async function enrollPerson(email) {
    const { id, subject } = await addPrimary(db, email);
    await enroll(authDb, db, subject, email);
    const client = browser();
    assert.equal(
      (await client.request('/auth/login/passwordless', 'POST', { email }))
        .status,
      200
    );
    const code = inbox.get(email);
    assert.ok(code);
    assert.equal(
      (await client.request('/auth/login/verify-code', 'POST', { email, code }))
        .status,
      200
    );
    return { ...client, id, subject, email };
  }

  async function designate({ subject }) {
    const { rowCount } = await db.query(
      'UPDATE workspace_auth.team_bootstrap SET operator_subject = $1 WHERE singleton AND NOT closed',
      [subject]
    );
    return rowCount;
  }

  return {
    authDb,
    browser,
    db,
    designate,
    enrollPerson,
    provision,
    reader,
    writer,
    readerRole,
    writerRole,
  };
}

test('team creation requires an operator-designated verified session and exact origin', async (t) => {
  const { authDb, browser, db, designate, enrollPerson } = await workspace(t);
  const operator = await enrollPerson('operator@example.test');
  const visitor = await enrollPerson('visitor@example.test');
  const body = { name: 'Private Team' };
  assert.equal((await operator.request(path, 'POST', body)).status, 403);
  await designate(operator);
  assert.equal((await visitor.request(path, 'POST', body)).status, 403);
  assert.equal(
    (await operator.request(path, 'POST', body, { origin: null })).status,
    403
  );
  assert.equal(
    (
      await operator.request(path, 'POST', body, {
        origin: 'https://other.example.test',
      })
    ).status,
    403
  );
  assert.equal(
    (
      await operator.request(path, 'POST', body, {
        authorization: 'Bearer unused',
      })
    ).status,
    403
  );
  const accessCookie = operator.cookies.get('macro-access-token');
  assert.ok(accessCookie);
  assert.equal(
    (
      await browser().request(path, 'POST', body, {
        cookie: `macro-access-token=${accessCookie}`,
      })
    ).status,
    401
  );
  assert.equal(
    (await operator.request(path, 'POST', { ...body, owner_id: visitor.id }))
      .status,
    400
  );
  assert.equal(
    (
      await operator.request(path, 'POST', {
        ...body,
        allow_domain_join: 'true',
      })
    ).status,
    400
  );
  await authDb.query('DELETE FROM session WHERE "userId" = $1', [
    operator.subject,
  ]);
  assert.equal((await operator.request(path, 'POST', body)).status, 401);
  assert.equal((await db.query('SELECT 1 FROM team')).rowCount, 0);
});

test('concurrent creation and replay keep one unbilled owner and the first team name', async (t) => {
  const { db, designate, enrollPerson } = await workspace(t);
  const operator = await enrollPerson('operator@example.test');
  await designate(operator);
  const body = { name: '  Private - Team  ', allow_domain_join: true };
  await db.query(
    'INSERT INTO team (id, name, slug, owner_id) SELECT id, name, slug, owner_id FROM team WHERE FALSE'
  );
  const responses = await Promise.all([
    operator.request(path, 'POST', body),
    operator.request(path, 'POST', body),
  ]);
  assert.deepEqual(
    responses.map(({ status }) => status),
    [200, 200]
  );
  const [created, replay] = await Promise.all(
    responses.map((res) => res.json())
  );
  assert.match(created.id, /^[a-f0-9-]{14}7/);
  assert.deepEqual(created, {
    id: created.id,
    name: 'Private - Team',
    slug: 'PRIVATE_TEAM',
    owner_id: operator.id,
    crm_enabled: true,
    auto_join_domain: null,
    enterprise: false,
    allow_non_admin_invites: false,
    default_link_share: 'TEAM',
    language: null,
  });
  assert.deepEqual(replay, created);
  const roster = await (await operator.request(path)).json();
  assert.deepEqual(roster.team, created);
  assert.deepEqual(
    roster.members.map(({ user_id, role }) => [user_id, role]),
    [[operator.id, 'owner']]
  );
  assert.deepEqual(
    (
      await db.query(
        'SELECT paying, subscription_id, seat_count, auto_join_domain, allow_non_admin_invites FROM team'
      )
    ).rows,
    [
      {
        paying: false,
        subscription_id: null,
        seat_count: 1,
        auto_join_domain: null,
        allow_non_admin_invites: false,
      },
    ]
  );
  assert.equal((await db.query('SELECT 1 FROM "RolesOnUsers"')).rowCount, 0);
  assert.equal((await db.query('SELECT 1 FROM comms_channels')).rowCount, 0);
  assert.equal(
    (await operator.request(path, 'POST', { name: 'Another name' })).status,
    409
  );

  assert.equal(
    (
      await operator.request(`${path}/invite`, 'POST', {
        invites: [{ email: 'invitee@example.test' }],
      })
    ).status,
    502
  );
  assert.equal(
    (await db.query('SELECT seat_count FROM team')).rows[0].seat_count,
    1
  );
  assert.equal((await db.query('SELECT 1 FROM team_user')).rowCount, 1);
  assert.equal((await db.query('SELECT 1 FROM team_invite')).rowCount, 1);

  assert.equal(
    (await operator.request(path, 'PATCH', { name: 'Renamed team' })).status,
    204
  );
  const retried = await (await operator.request(path, 'POST', body)).json();
  assert.equal(retried.id, created.id);
  assert.equal(retried.name, 'Renamed team');
  await db.query(
    'UPDATE workspace_auth.team_bootstrap SET operator_subject = NULL'
  );
  assert.equal((await operator.request(path, 'POST', body)).status, 403);
});

test('two enrolled recipients accept direct invitations using only the runtime grants', async (t) => {
  const messages = new Map();
  const { db, designate, enrollPerson } = await workspace(t, {
    deliverInvite: async (address, link) => messages.set(address, link),
  });
  const owner = await enrollPerson('owner@example.test');
  const first = await enrollPerson('first@example.test');
  const second = await enrollPerson('second@example.test');
  await designate(owner);
  const created = await owner.request(path, 'POST', { name: 'Test Team' });
  assert.equal(created.status, 200);
  const { id: teamId } = await created.json();
  const autoJoin = randomUUID();
  const optIn = randomUUID();
  await db.query(
    `INSERT INTO comms_channels (id, team_id, auto_join_team)
     VALUES ($1, $3, true), ($2, $3, false)`,
    [autoJoin, optIn, teamId]
  );
  await db.query(
    `INSERT INTO comms_channel_participants (channel_id, user_id, role, left_at)
     VALUES ($1, $2, 'admin', now())`,
    [autoJoin, second.id]
  );

  const recipients = [first, second];
  const sent = await owner.request(`${path}/invite`, 'POST', {
    team_id: teamId,
    invites: recipients.map(({ email }) => ({ email })),
  });
  assert.equal(sent.status, 200);
  assert.equal(messages.size, 2);
  const before = await (await owner.request(path)).json();
  assert.deepEqual(before.members.map(({ user_id }) => user_id), [owner.id]);
  assert.equal((await first.request(path)).status, 204);
  assert.equal((await second.request(path)).status, 204);

  for (const recipient of recipients) {
    const link = new URL(messages.get(recipient.email));
    assert.equal(link.origin, origin);
    assert.equal(link.pathname, '/app/team-invite');
    const inviteId = link.searchParams.get('id');
    const { invites } = await (
      await recipient.request(`${path}/user/invites`)
    ).json();
    assert.deepEqual(invites.map(({ id }) => id), [inviteId]);
    const accepted = await recipient.request(
      `${path}/join/${inviteId}`,
      'GET',
      undefined,
      {
        origin: null,
        'sec-fetch-site': 'same-origin',
        'sec-fetch-mode': 'cors',
        'sec-fetch-dest': 'empty',
      }
    );
    assert.equal(accepted.status, 204, await accepted.text());
    const roster = await (await recipient.request(path)).json();
    assert.equal(roster.team.id, teamId);
    assert.equal(
      roster.members.find(({ user_id }) => user_id === recipient.id)?.role,
      'member'
    );
    const pending = await (await recipient.request(`${path}/user/invites`)).json();
    assert.deepEqual(pending.invites, []);
  }

  const roster = await (await owner.request(path)).json();
  assert.deepEqual(
    roster.members.map(({ user_id }) => user_id).sort(),
    [owner.id, first.id, second.id].sort()
  );
  assert.equal(
    (await db.query('SELECT id FROM team_invite WHERE team_id = $1', [teamId]))
      .rowCount,
    0
  );
  assert.equal(
    (await db.query('SELECT seat_count FROM team WHERE id = $1', [teamId]))
      .rows[0].seat_count,
    3
  );
  assert.deepEqual(
    (await db.query(
      `SELECT channel_id, user_id, role FROM comms_channel_participants
       WHERE left_at IS NULL ORDER BY user_id`
    )).rows,
    [
      { channel_id: autoJoin, user_id: first.id, role: 'member' },
      { channel_id: autoJoin, user_id: second.id, role: 'member' },
    ]
  );
});

test('participant writes keep direct conversations private without exposing agent rows', async (t) => {
  const { db, reader, writer } = await workspace(t, {
    async beforeMigration({ db, readerRole }) {
      // A trigger attached before the upgrade remains callable after REVOKE.
      await db.query(`
        CREATE TABLE unrelated_participants (channel_id uuid, user_id text);
        CREATE TRIGGER old_implicit_execute
        BEFORE INSERT ON unrelated_participants
        FOR EACH ROW EXECUTE FUNCTION public.enforce_direct_agent_participant();
        GRANT INSERT ON unrelated_participants TO ${readerRole};
      `);
    },
  });
  const direct = randomUUID();
  const shared = randomUUID();
  const bot = randomUUID();
  const owner = 'macro|owner@example.test';
  const unrelated = 'macro|unrelated@example.test';
  await db.query('INSERT INTO comms_channels (id) VALUES ($1), ($2)', [
    direct,
    shared,
  ]);
  await db.query(
    `INSERT INTO public.comms_channel_agents (channel_id, bot_id, kind, user_id)
     VALUES ($1, $2, 'direct', $3)`,
    [direct, bot, owner]
  );

  for (const role of [reader, writer]) {
    await assert.rejects(
      role.query('SELECT channel_id, user_id, bot_id FROM public.comms_channel_agents'),
      { code: '42501' }
    );
    await assert.rejects(
      role.query('SELECT public.enforce_direct_agent_participant()'),
      { code: '42501' }
    );
  }
  await assert.rejects(
    reader.query(
      'INSERT INTO unrelated_participants (channel_id, user_id) VALUES ($1, $2)',
      [direct, unrelated]
    ),
    { code: '42809' }
  );

  const insert = `INSERT INTO public.comms_channel_participants (channel_id, user_id, role)
    VALUES ($1, $2, 'member')`;
  await assert.rejects(reader.query(insert, [shared, unrelated]), { code: '42501' });
  await assert.rejects(writer.query(insert, [direct, unrelated]), {
    code: '23514',
    constraint: 'direct_agent_participants',
  });
  await writer.query(insert, [direct, owner]);
  await writer.query(insert, [direct, `bot|${bot}`]);
  await writer.query(insert, [shared, unrelated]);
  await assert.rejects(
    db.query(
      `UPDATE public.comms_channel_participants SET channel_id = $1
       WHERE channel_id = $2 AND user_id = $3`,
      [direct, shared, unrelated]
    ),
    { code: '23514', constraint: 'direct_agent_participants' }
  );
});

test('removal requires a current scoped admin and revokes only the target team grants', async (t) => {
  const { browser, db, enrollPerson, writer } = await workspace(t);
  const owner = await enrollPerson('owner@example.test');
  const admin = await enrollPerson('admin@example.test');
  const member = await enrollPerson('member+alias@example.test');
  const agent = await addPrimary(db, 'agent@example.test');
  await db.query('UPDATE "User" SET "isAgent" = true WHERE id = $1', [agent.id]);
  const otherOwner = await addPrimary(db, 'other-owner@example.test');
  const otherMember = await addPrimary(db, 'other-member@example.test');
  const teamId = randomUUID();
  const otherTeamId = randomUUID();
  await db.query(
    `INSERT INTO team (id, owner_id, name, slug, seat_count) VALUES
     ($1, $2, 'Team', 'TEAM', 4), ($3, $4, 'Other', 'OTHER', 2)`,
    [teamId, owner.id, otherTeamId, otherOwner.id]
  );
  await db.query(
    `INSERT INTO team_user (team_id, user_id, team_role) VALUES
     ($1, $2, 'owner'), ($1, $3, 'admin'), ($1, $4, 'member'), ($1, $8, 'member'),
     ($5, $6, 'owner'), ($5, $7, 'member')`,
    [
      teamId, owner.id, admin.id, member.id,
      otherTeamId, otherOwner.id, otherMember.id, agent.id,
    ]
  );
  const autoJoin = randomUUID();
  const optIn = randomUUID();
  const direct = randomUUID();
  const another = randomUUID();
  await db.query(
    `INSERT INTO comms_channels (id, team_id, auto_join_team) VALUES
     ($1, $5, true), ($2, $5, false), ($3, NULL, false), ($4, $6, false)`,
    [autoJoin, optIn, direct, another, teamId, otherTeamId]
  );
  await db.query(
    `INSERT INTO comms_channel_agents (channel_id, bot_id, kind, user_id)
     VALUES ($1, $2, 'direct', $3)`,
    [direct, randomUUID(), member.id]
  );
  await db.query(
    `INSERT INTO comms_channel_participants (channel_id, user_id, role)
     SELECT channel_id, $2, 'member' FROM unnest($1::uuid[]) AS c(channel_id)`,
    [[autoJoin, optIn, direct, another], member.id]
  );
  const staleInviteId = randomUUID();
  const otherInviteId = randomUUID();
  await db.query(
    `INSERT INTO team_invite (id, team_id, email, invited_by)
     VALUES ($1, $2, $3, $4), ($5, $6, $3, $7)`,
    [staleInviteId, teamId, member.email, owner.id, otherInviteId, otherTeamId, otherOwner.id]
  );

  const withoutScope = `${path}/remove/${encodeURIComponent(member.id)}`;
  const remove = (user, target, scope = teamId, headers) => user.request(
    `${path}/remove/${encodeURIComponent(target.id)}?team_id=${scope}`,
    'DELETE',
    undefined,
    headers
  );
  assert.equal((await remove(browser(), member)).status, 401);
  assert.equal((await remove(member, admin)).status, 403);
  assert.equal((await remove(admin, member, otherTeamId)).status, 409);
  assert.equal((await remove(admin, otherMember)).status, 404);
  assert.equal((await remove(admin, owner)).status, 403);
  assert.equal((await remove(admin, admin)).status, 403);
  assert.equal((await remove(admin, agent)).status, 404);
  assert.equal((await admin.request(withoutScope, 'DELETE')).status, 400);
  assert.equal((await remove(admin, member, 'invalid')).status, 400);
  assert.equal((await remove(admin, member, teamId, { origin: null })).status, 403);
  assert.equal(
    (await remove(admin, member, teamId, { authorization: 'Bearer unused' })).status,
    403
  );
  await assert.rejects(
    writer.query(
      'SELECT workspace_auth.remove_team_member($1, $2, $3, $4, $5)',
      [admin.id, owner.subject, admin.email, teamId, member.id]
    ),
    { code: 'WA403' }
  );

  await db.query('UPDATE team SET paying = true WHERE id = $1', [teamId]);
  assert.equal((await remove(admin, member)).status, 422);
  await db.query('UPDATE team SET paying = false, enterprise = true WHERE id = $1', [teamId]);
  assert.equal((await remove(admin, member)).status, 422);
  await db.query('UPDATE team SET enterprise = false WHERE id = $1', [teamId]);
  await db.query('UPDATE team_user SET seat_included = true WHERE user_id = $1', [member.id]);
  assert.equal((await remove(admin, member)).status, 404);
  await db.query('UPDATE team_user SET seat_included = false WHERE user_id = $1', [member.id]);

  await db.query(`ALTER TABLE comms_channel_participants
    ADD CONSTRAINT fail_revocation CHECK (left_at IS NULL)`);
  assert.equal((await remove(admin, member)).status, 503);
  assert.equal((await member.request(path)).status, 200);
  assert.equal(
    (await db.query('SELECT seat_count FROM team WHERE id = $1', [teamId]))
      .rows[0].seat_count,
    4
  );
  assert.equal(
    (await db.query('SELECT 1 FROM team_invite WHERE id = $1', [staleInviteId])).rowCount,
    1
  );
  await db.query('ALTER TABLE comms_channel_participants DROP CONSTRAINT fail_revocation');

  const removals = await Promise.all([remove(admin, member), remove(admin, member)]);
  assert.deepEqual(removals.map(({ status }) => status).sort(), [204, 404]);
  assert.equal((await member.request(path)).status, 204);
  assert.deepEqual(await (await member.request(`${path}/user`)).json(), []);
  assert.equal((await member.request('/auth/user/me')).status, 200);
  const directory = await (
    await member.request('/auth/user/get_names_with_email', 'POST', {
      user_ids: [admin.id],
    })
  );
  assert.equal(directory.status, 200);
  assert.deepEqual(await directory.json(), { names: [] });
  const accept = await member.request(`${path}/join/${staleInviteId}`, 'GET', undefined, {
    origin: null,
    'sec-fetch-site': 'same-origin',
    'sec-fetch-mode': 'cors',
    'sec-fetch-dest': 'empty',
  });
  assert.equal(accept.status, 404);
  assert.deepEqual(
    (await db.query('SELECT id FROM team_invite')).rows,
    [{ id: otherInviteId }]
  );
  assert.deepEqual(
    (await db.query(
      `SELECT channel_id FROM comms_channel_participants
       WHERE user_id = $1 AND left_at IS NULL ORDER BY channel_id`,
      [member.id]
    )).rows.map(({ channel_id }) => channel_id),
    [direct, another].sort()
  );
  assert.deepEqual(
    (await db.query('SELECT user_id FROM team_user WHERE team_id = $1', [otherTeamId]))
      .rows.map(({ user_id }) => user_id).sort(),
    [otherOwner.id, otherMember.id].sort()
  );
  const roster = await (await owner.request(path)).json();
  assert.deepEqual(
    roster.members.map(({ user_id }) => user_id).sort(),
    [admin.id, agent.id, owner.id].sort()
  );
  assert.equal(
    (await db.query('SELECT seat_count FROM team WHERE id = $1', [teamId]))
      .rows[0].seat_count,
    3
  );
  assert.equal((await remove(owner, admin)).status, 204);
  assert.equal((await remove(admin, owner)).status, 403);
});

test('an ordinary team insert permanently closes bootstrap, without a request', async (t) => {
  const { db, designate, enrollPerson } = await workspace(t);
  const operator = await enrollPerson('operator@example.test');
  const incumbent = await enrollPerson('incumbent@example.test');
  await designate(operator);
  const original = randomUUID();
  await db.query(
    "INSERT INTO team (id, name, slug, owner_id, seat_count) VALUES ($1, 'Existing', 'EXISTING', $2, 2)",
    [original, incumbent.id]
  );
  await db.query(
    "INSERT INTO team_user (user_id, team_id, team_role) VALUES ($1, $3, 'owner'), ($2, $3, 'member')",
    [incumbent.id, operator.id, original]
  );
  const body = { name: 'New team' };
  assert.deepEqual(
    (
      await db.query(
        'SELECT team_id, team_role FROM team_user WHERE user_id = $1',
        [operator.id]
      )
    ).rows,
    [{ team_id: original, team_role: 'member' }]
  );

  await db.query('DELETE FROM team_user; DELETE FROM team');
  assert.equal((await operator.request(path, 'POST', body)).status, 409);
  assert.equal(await designate(operator), 0);
  assert.deepEqual(
    (
      await db.query(
        'SELECT closed, team_id FROM workspace_auth.team_bootstrap'
      )
    ).rows,
    [{ closed: true, team_id: null }]
  );
});

test('an existing installation stays closed after its last team is removed', async (t) => {
  const { db, designate, enrollPerson } = await workspace(t, {
    async beforeMigration({ db }) {
      const { id } = await addPrimary(db, 'incumbent@example.test');
      await db.query(
        'INSERT INTO team (id, name, slug, owner_id) VALUES ($1, $2, $3, $4)',
        [randomUUID(), 'Existing', 'EXISTING', id]
      );
    },
  });
  await db.query('DELETE FROM team');
  const operator = await enrollPerson('operator@example.test');
  assert.equal(await designate(operator), 0);
  assert.equal(
    (await operator.request(path, 'POST', { name: 'New team' })).status,
    403
  );
  assert.deepEqual(
    (
      await db.query(
        'SELECT closed, team_id FROM workspace_auth.team_bootstrap'
      )
    ).rows,
    [{ closed: true, team_id: null }]
  );
});

test('membership failure rolls back closure, but deleting a successful bootstrap does not reopen it', async (t) => {
  const { db, designate, enrollPerson } = await workspace(t);
  const operator = await enrollPerson('operator@example.test');
  await designate(operator);
  const body = { name: 'New team' };
  await db.query(
    "ALTER TABLE team_user ADD CONSTRAINT deny_owner CHECK (team_role <> 'owner')"
  );
  assert.equal((await operator.request(path, 'POST', body)).status, 503);
  assert.equal((await db.query('SELECT 1 FROM team')).rowCount, 0);
  assert.deepEqual(
    (
      await db.query(
        'SELECT closed, team_id FROM workspace_auth.team_bootstrap'
      )
    ).rows,
    [{ closed: false, team_id: null }]
  );
  await db.query('ALTER TABLE team_user DROP CONSTRAINT deny_owner');

  const created = await operator.request(path, 'POST', body);
  assert.equal(created.status, 200);
  await db.query('DELETE FROM team_user; DELETE FROM team');
  assert.equal((await operator.request(path, 'POST', body)).status, 409);
  assert.equal((await db.query('SELECT 1 FROM team')).rowCount, 0);
});

test('migration and provisioning refuse unexpected grants and inherited callers', async (t) => {
  const { db, provision, reader, writer, readerRole, writerRole } =
    await workspace(t, {
      async beforeMigration({ db, migrationSql, readerRole }) {
        await db.query(
          `ALTER DEFAULT PRIVILEGES GRANT EXECUTE ON FUNCTIONS TO ${readerRole}`
        );
        await assert.rejects(
          db.query(migrationSql),
          /Unexpected workspace team bootstrap ACL/
        );
        assert.equal(
          (await db.query("SELECT to_regnamespace('workspace_auth') AS schema"))
            .rows[0].schema,
          null
        );
        await db.query(
          `ALTER DEFAULT PRIVILEGES REVOKE EXECUTE ON FUNCTIONS FROM ${readerRole}`
        );
      },
    });

  const create =
    'SELECT workspace_auth.create_first_team(NULL, NULL, NULL, NULL, NULL)';
  await assert.rejects(reader.query(create), { code: '42501' });
  await assert.rejects(writer.query(create), { code: 'WA403' });
  await assert.rejects(
    writer.query('SELECT operator_subject FROM workspace_auth.team_bootstrap'),
    { code: '42501' }
  );
  await assert.rejects(
    writer.query('UPDATE workspace_auth.team_bootstrap SET closed = FALSE'),
    { code: '42501' }
  );
  const remove =
    'SELECT workspace_auth.remove_team_member(NULL, NULL, NULL, NULL, NULL)';
  await assert.rejects(reader.query(remove), { code: '42501' });
  await assert.rejects(writer.query(remove), { code: 'WA403' });
  await assert.rejects(writer.query('DELETE FROM team_user WHERE FALSE'), {
    code: '42501',
  });

  await db.query(
    `GRANT SELECT (operator_subject) ON workspace_auth.team_bootstrap TO ${readerRole}`
  );
  const column = provision();
  assert.notEqual(column.status, 0);
  assert.match(column.stderr, /Unexpected workspace team bootstrap ACL/);
  await db.query(
    `REVOKE SELECT (operator_subject) ON workspace_auth.team_bootstrap FROM ${readerRole}`
  );

  await db.query('GRANT USAGE ON SCHEMA workspace_auth TO PUBLIC');
  const publicRole = provision();
  assert.notEqual(publicRole.status, 0);
  assert.match(publicRole.stderr, /Unexpected workspace team bootstrap ACL/);
  await db.query('REVOKE USAGE ON SCHEMA workspace_auth FROM PUBLIC');

  await db.query(`GRANT DELETE ON team_user TO ${writerRole}`);
  assert.notEqual(provision().status, 0);
  await db.query(`REVOKE DELETE ON team_user FROM ${writerRole}`);

  await db.query(`GRANT ${writerRole} TO ${readerRole}`);
  const membership = provision();
  assert.notEqual(membership.status, 0);
  assert.match(membership.stderr, /Unexpected role membership/);
  await db.query(`REVOKE ${writerRole} FROM ${readerRole}`);
  assert.equal(provision().status, 0);
});
