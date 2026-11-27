import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { getMigrations } from 'better-auth/db/migration';
import pg from 'pg';
import { authOptions, workspaceAuth } from '../auth.mjs';
import { enroll, offboard } from '../profile.mjs';

const origin = 'https://workspace.example.test';
const fixtures = readFileSync(
  new URL('./fixtures.sql', import.meta.url),
  'utf8',
);

async function workspace(t, overrides = {}) {
  const connectionString = process.env.TEST_DATABASE_URL;
  assert.ok(
    connectionString,
    'set TEST_DATABASE_URL to a disposable PostgreSQL database',
  );
  const suffix = randomBytes(6).toString('hex');
  const authSchema = `auth_${suffix}`;
  const macroSchema = `macro_${suffix}`;
  const pool = (schema) =>
    new pg.Pool({
      connectionString,
      options: `-c search_path=${schema}`,
      statement_timeout: 5000,
    });
  const authDb = pool(authSchema);
  const db = pool(macroSchema);
  t.after(async () => {
    try {
      await db.query(
        `DROP SCHEMA IF EXISTS ${authSchema}, ${macroSchema} CASCADE`,
      );
    } finally {
      await Promise.all([db.end(), authDb.end()]);
    }
  });
  await db.query(`CREATE SCHEMA ${authSchema}; CREATE SCHEMA ${macroSchema}`);
  await db.query(fixtures);

  const inbox = new Map();
  const config = {
    origin,
    tenant: 'local',
    audience: 'workspace-api',
    authDb,
    macroDb: db,
    settingsDb: db,
    sessionSecret: randomBytes(32).toString('hex'),
    accessSecret: randomBytes(32).toString('hex'),
    deliver: async (email, code) => {
      inbox.set(email, code);
    },
    ...overrides,
  };
  await (await getMigrations(authOptions(config))).runMigrations();
  const handle = workspaceAuth(config);

  let nextPeer = 1;
  function browser() {
    const peer = `127.0.0.${nextPeer++}`;
    const cookies = new Map();
    async function request(path, method = 'GET', body, headers) {
      const requestHeaders = new Headers({
        origin,
        cookie: [...cookies]
          .map(([name, value]) => `${name}=${value}`)
          .join('; '),
        'content-type': 'application/json',
        'sec-fetch-site': 'same-origin',
        'sec-fetch-mode': 'cors',
        'sec-fetch-dest': 'empty',
      });
      for (const [name, value] of Object.entries(headers ?? {})) {
        if (value === undefined) requestHeaders.delete(name);
        else requestHeaders.set(name, value);
      }
      const res = await handle(
        new Request(origin + path, {
          method,
          headers: requestHeaders,
          body: body === undefined ? undefined : JSON.stringify(body),
        }),
        peer,
      );
      for (const header of res.headers.getSetCookie()) {
        const cookie = header.split(';')[0];
        const eq = cookie.indexOf('=');
        cookies.set(cookie.slice(0, eq), cookie.slice(eq + 1));
      }
      return res;
    }
    return { request, cookies };
  }

  async function addUser(email, { session = true } = {}) {
    const subject = randomUUID();
    const id = `macro|${email}`;
    await db.query('INSERT INTO macro_user (id, email) VALUES ($1, $2)', [
      subject,
      email,
    ]);
    await db.query(
      'INSERT INTO "User" (id, email, macro_user_id) VALUES ($1, $2, $3)',
      [id, email, subject],
    );
    await db.query(
      'INSERT INTO macro_user_email_verification VALUES ($1, $2, true)',
      [subject, email],
    );
    const client = browser();
    if (session) {
      await enroll(authDb, db, subject, email);
      assert.equal(
        (await client.request('/auth/login/passwordless', 'POST', { email }))
          .status,
        200,
      );
      const code = inbox.get(email);
      assert.ok(code);
      assert.equal(
        (
          await client.request('/auth/login/verify-code', 'POST', {
            email,
            code,
          })
        ).status,
        200,
      );
    }
    return { ...client, email, id, subject };
  }

  async function addTeam(owner, members = []) {
    const id = randomUUID();
    await db.query(
      "INSERT INTO team (id, owner_id, name, slug, seat_count) VALUES ($1, $2, 'Test team', 'TEST', $3)",
      [id, owner.id, members.length + 1],
    );
    await db.query(
      'INSERT INTO team_user (team_id, user_id, team_role) VALUES ($1, $2, $3)',
      [id, owner.id, 'owner'],
    );
    for (const [user, role] of members) {
      await db.query(
        'INSERT INTO team_user (team_id, user_id, team_role) VALUES ($1, $2, $3)',
        [id, user.id, role],
      );
    }
    return id;
  }

  return { addTeam, addUser, authDb, browser, config, db, inbox };
}

test('account name writes the current primary profile and preserves omitted fields', async (t) => {
  const { addUser } = await workspace(t);
  const { request, subject } = await addUser('profile@example.test');
  const path = '/auth/user/name';
  assert.deepEqual(await (await request(path)).json(), {
    id: subject,
    first_name: null,
    last_name: null,
    is_agent: false,
  });
  assert.equal(
    (await request(`${path}?first_name=Ren%C3%A9&last_name=Example`, 'PUT'))
      .status,
    200,
  );
  assert.equal((await request(`${path}?first_name=New`, 'PUT')).status, 200);
  assert.deepEqual(await (await request(path)).json(), {
    id: subject,
    first_name: 'New',
    last_name: 'Example',
    is_agent: false,
  });
  assert.equal(
    (await request(`${path}?first_name=Other&user_id=another`, 'PUT')).status,
    400,
  );
  assert.equal(
    (await request(`${path}?first_name=A&first_name=B`, 'PUT')).status,
    400,
  );
  assert.equal(
    (
      await request(`${path}?last_name=Other`, 'PUT', undefined, {
        origin: 'https://other.example.test',
      })
    ).status,
    403,
  );
  assert.equal((await (await request(path)).json()).last_name, 'Example');
});

test('language, tutorial and consent use their real account fields and validate the payload', async (t) => {
  const { addUser } = await workspace(t);
  const { request } = await addUser('preferences@example.test');
  const path = '/auth/user/language';
  assert.deepEqual(await (await request(path)).json(), { language: null });
  assert.equal((await request(path, 'PUT', { language: 'pt-PT' })).status, 204);
  assert.deepEqual(await (await request(path)).json(), { language: 'pt-PT' });
  assert.equal((await request(path, 'PUT', { language: 'pt-BR' })).status, 400);
  assert.equal((await request(path, 'PUT', { language: null })).status, 204);
  assert.deepEqual(await (await request(path)).json(), { language: null });
  assert.equal(
    (await request('/auth/user/tutorial', 'PATCH', { tutorialComplete: true }))
      .status,
    200,
  );
  assert.equal(
    (await request('/auth/user/ai_consent', 'PATCH', { aiDataConsent: 'true' }))
      .status,
    400,
  );
  assert.equal(
    (
      await request(
        '/auth/user/ai_consent',
        'PATCH',
        { aiDataConsent: true },
        {
          'content-type': 'text/plain',
        },
      )
    ).status,
    415,
  );
  assert.equal(
    (await request('/auth/user/ai_consent', 'PATCH', { aiDataConsent: true }))
      .status,
    200,
  );
  const legacy = await (
    await request('/auth/user/legacy_user_permissions')
  ).json();
  assert.equal(legacy.tutorialComplete, true);
  assert.equal(legacy.aiDataConsent, true);
});

test('settings require a current Better Auth session, not a valid Macro access cookie', async (t) => {
  const { addUser, authDb, browser, db } = await workspace(t);
  const user = await addUser('session@example.test');
  const cookie = [...user.cookies]
    .map(([name, value]) => `${name}=${value}`)
    .join('; ');
  const access = user.cookies.get('macro-access-token');
  assert.ok(access);
  const path = '/auth/user/language';
  assert.equal(
    (
      await browser().request(
        path,
        'PUT',
        { language: 'en' },
        {
          cookie: `macro-access-token=${access}`,
        },
      )
    ).status,
    401,
  );
  assert.equal(
    (
      await user.request(
        path,
        'PUT',
        { language: 'en' },
        {
          authorization: `Bearer ${access}`,
        },
      )
    ).status,
    403,
  );
  assert.equal(
    (
      await user.request(
        path,
        'PUT',
        { language: 'en' },
        {
          'x-macro-code-execution': '1',
        },
      )
    ).status,
    403,
  );
  assert.equal((await user.request('/auth/logout', 'POST')).status, 200);
  assert.equal(
    (await user.request(path, 'PUT', { language: 'en' }, { cookie })).status,
    401,
  );
  assert.equal((await authDb.query('SELECT 1 FROM session')).rowCount, 0);
  assert.equal(
    (await db.query('SELECT language FROM "User" WHERE id=$1', [user.id]))
      .rows[0].language,
    null,
  );
});

test('offboarding invalidates a current session even when the Better Auth login cannot be deleted', async (t) => {
  const { addUser, addTeam, authDb, db } = await workspace(t);
  const owner = await addUser('offboard@example.test');
  await addTeam(owner);
  await authDb.query(`CREATE FUNCTION refuse_delete() RETURNS trigger LANGUAGE plpgsql AS
    'BEGIN RAISE EXCEPTION ''test refusal''; END';
    CREATE TRIGGER refuse_delete BEFORE DELETE ON "user" FOR EACH ROW EXECUTE FUNCTION refuse_delete()`);
  await assert.rejects(() => offboard(authDb, db, owner.subject, owner.email));
  assert.equal((await authDb.query('SELECT 1 FROM session')).rowCount, 1);
  assert.equal((await owner.request('/auth/team')).status, 401);
  assert.equal(
    (await owner.request('/auth/team', 'PATCH', { name: 'Rejected' })).status,
    401,
  );
});

test('profile directory does not disclose unrelated, blocked, linked or unverified profiles', async (t) => {
  const { addUser, addTeam, db } = await workspace(t);
  const owner = await addUser('directory-owner@example.test');
  const peer = await addUser('directory-peer@example.test', { session: false });
  const outside = await addUser('directory-outsider@example.test', {
    session: false,
  });
  const blocked = await addUser('directory-blocked+alias@example.test', {
    session: false,
  });
  const unverified = await addUser('directory-unverified@example.test', {
    session: false,
  });
  const agent = await addUser('directory-agent@example.test', {
    session: false,
  });
  const alias = 'macro|directory-peer-alias@example.test';
  await db.query(
    `INSERT INTO "User" (id, email, macro_user_id) VALUES ($1, $2, $3)`,
    [alias, 'directory-peer-alias@example.test', peer.subject],
  );
  await addTeam(owner, [
    [peer, 'member'],
    [blocked, 'member'],
    [agent, 'member'],
    [unverified, 'member'],
    [{ id: alias }, 'member'],
  ]);
  await addTeam(outside);
  await db.query('INSERT INTO "BlockedEmail" VALUES ($1)', [
    'directory-blocked@example.test',
  ]);
  await db.query('UPDATE "User" SET "isAgent"=true WHERE id=$1', [agent.id]);
  await db.query(
    'UPDATE macro_user_email_verification SET is_verified=false WHERE macro_user_id=$1',
    [unverified.subject],
  );
  await db.query(
    `INSERT INTO macro_user_info (macro_user_id, first_name, profile_picture, profile_picture_hash)
     VALUES ($1, 'Visible', '/static-file/file/test-avatar', 'test-hash'),
            ($2, 'Private', '/static-file/file/not-visible', NULL),
            ($3, 'Self', 'https://external.example.test/avatar', NULL)`,
    [peer.subject, outside.subject, owner.subject],
  );
  const ids = [
    owner.id,
    peer.id,
    outside.id,
    alias,
    blocked.id,
    unverified.id,
    agent.id,
    peer.id,
  ];
  for (const path of [
    '/auth/user/get_names',
    '/auth/user/get_names_with_email',
  ]) {
    const res = await owner.request(path, 'POST', { user_ids: ids });
    assert.equal(res.status, 200);
    const { names } = await res.json();
    assert.deepEqual(
      Object.fromEntries(names.map((row) => [row.id, row.first_name])),
      {
        [owner.id]: 'Self',
        [peer.id]: 'Visible',
      },
    );
    assert.equal(
      (
        await owner.request(path, 'POST', {
          user_ids: Array(201).fill(owner.id),
        })
      ).status,
      400,
    );
  }
  const result = await owner.request('/auth/user/profile_pictures', 'POST', {
    user_id_list: ids,
  });
  assert.equal(result.status, 200);
  assert.deepEqual(await result.json(), {
    pictures: [
      {
        id: peer.id,
        url: `${origin}/static-file/file/test-avatar`,
        checksum: 'test-hash',
      },
    ],
  });
});

test('team reads return no content for no team and scope roster and permissions to the caller', async (t) => {
  const { addTeam, addUser, db } = await workspace(t);
  const owner = await addUser('roster-owner@example.test');
  const member = await addUser('roster-member@example.test');
  const other = await addUser('roster-outside@example.test');
  assert.equal((await other.request('/auth/team')).status, 204);
  assert.deepEqual(await (await other.request('/auth/team/user')).json(), []);
  const teamId = await addTeam(owner, [[member, 'member']]);
  const otherTeam = await addTeam(other);
  await db.query('UPDATE team_user SET crm_access=false WHERE user_id=$1', [
    member.id,
  ]);
  await db.query('INSERT INTO "Permission" VALUES ($1, $2)', [
    'read:settings_test',
    'Test permission',
  ]);
  await db.query(
    'INSERT INTO "RolesOnPermissions" ("roleId","permissionId") VALUES ($1, $2)',
    ['settings_test', 'read:settings_test'],
  );
  await db.query('INSERT INTO "RolesOnUsers" VALUES ($1,$2)', [
    owner.id,
    'settings_test',
  ]);
  const result = await member.request(`/auth/team?team_id=${otherTeam}`);
  assert.equal(result.status, 200);
  assert.equal(result.headers.get('cache-control'), 'no-store');
  const data = await result.json();
  assert.equal(data.team.id, teamId);
  assert.equal(data.team.allow_non_admin_invites, false);
  assert.deepEqual(
    new Set(data.members.map((row) => row.user_id)),
    new Set([owner.id, member.id]),
  );
  assert.deepEqual(data.crm_member_access, {
    [owner.id]: true,
    [member.id]: false,
  });
  assert.deepEqual(await (await member.request('/auth/team/user')).json(), [
    data.team,
  ]);
  assert.deepEqual(await (await owner.request('/auth/permissions/me')).json(), [
    'read:settings_test',
  ]);
  assert.deepEqual(
    await (await member.request('/auth/permissions/me')).json(),
    [],
  );
  assert.deepEqual(await (await owner.request('/auth/permissions')).json(), [
    { id: 'read:settings_test', description: 'Test permission' },
  ]);
});

test('team patch rechecks live roles and applies owner changes or a role batch atomically', async (t) => {
  const { addTeam, addUser, db } = await workspace(t);
  const owner = await addUser('patch-owner@example.test');
  const admin = await addUser('patch-admin@example.test');
  const member = await addUser('patch-member@example.test');
  const other = await addUser('patch-outside@example.test', { session: false });
  const teamId = await addTeam(owner, [
    [admin, 'admin'],
    [member, 'member'],
  ]);
  await addTeam(other);
  const patch = (user, body) => user.request('/auth/team', 'PATCH', body);
  assert.equal((await patch(member, { language: 'fr' })).status, 403);
  assert.equal((await patch(admin, { name: 'Not owner' })).status, 403);
  assert.equal(
    (await patch(admin, { language: 'fr', default_link_share: null })).status,
    204,
  );
  assert.equal(
    (await patch(owner, { default_link_share: 'PUBLIC' })).status,
    422,
  );
  assert.equal(
    (
      await patch(owner, {
        name: 'Refused',
        user_role_updates: [
          { team_user_id: member.id, role: 'admin' },
          { team_user_id: other.id, role: 'member' },
        ],
      })
    ).status,
    409,
  );
  assert.equal(
    (
      await patch(owner, {
        user_role_updates: [{ team_user_id: owner.id, role: 'member' }],
      })
    ).status,
    409,
  );
  assert.equal(
    (
      await patch(owner, {
        user_role_updates: [{ team_user_id: member.id, role: 'owner' }],
      })
    ).status,
    400,
  );
  const unchanged = await (await member.request('/auth/team')).json();
  assert.equal(unchanged.team.name, 'Test team');
  assert.equal(
    unchanged.members.find((row) => row.user_id === member.id).role,
    'member',
  );
  assert.equal(
    (
      await patch(owner, {
        name: 'Updated team',
        slug: 'new-team',
        user_role_updates: [
          { team_user_id: member.id, role: 'admin' },
          { team_user_id: admin.id, role: 'member' },
        ],
      })
    ).status,
    204,
  );
  assert.equal((await patch(admin, { language: 'ja' })).status, 403);
  const updated = await (await member.request('/auth/team')).json();
  assert.equal(updated.team.id, teamId);
  assert.equal(updated.team.name, 'Updated team');
  assert.equal(updated.team.slug, 'NEW_TEAM');
  assert.equal(updated.team.language, 'fr');
  assert.equal(updated.team.default_link_share, null);
  assert.equal(
    updated.members.find((row) => row.user_id === member.id).role,
    'admin',
  );
  // A legacy owner row without matching owner membership is not a grant.
  await db.query('DELETE FROM team_user WHERE user_id=$1', [owner.id]);
  assert.equal((await patch(owner, { name: 'Inconsistent' })).status, 409);
});

test('missing writer configuration leaves reads and sign-in available and writes fail closed', async (t) => {
  const { addUser } = await workspace(t, { settingsDb: undefined });
  const { request } = await addUser('readonly@example.test');
  assert.equal((await request('/auth/user/language')).status, 200);
  assert.equal(
    (await request('/auth/user/language', 'PUT', { language: 'en' })).status,
    503,
  );
});
