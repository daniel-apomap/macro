import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { getMigrations } from 'better-auth/db/migration';
import pg from 'pg';
import { authOptions, workspaceAuth } from '../auth.mjs';
import { enroll, offboard } from '../profile.mjs';
import { addPrimary, workspace as provisionedWorkspace } from './provisioned-workspace.mjs';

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
  const { enrollPerson, db } = await provisionedWorkspace(t);
  const owner = await enrollPerson('directory-owner@example.test');
  const peer = await addPrimary(db, 'directory-peer@example.test');
  const outside = await addPrimary(db, 'directory-outsider@example.test');
  const blocked = await addPrimary(db, 'directory-blocked+alias@example.test');
  const unverified = await addPrimary(db, 'directory-unverified@example.test');
  const agent = await addPrimary(db, 'directory-agent@example.test');
  const alias = 'macro|directory-peer-alias@example.test';
  await db.query(
    `INSERT INTO "User" (id, email, macro_user_id) VALUES ($1, $2, $3)`,
    [alias, 'directory-peer-alias@example.test', peer.subject],
  );
  const ownTeam = randomUUID();
  const otherTeam = randomUUID();
  await db.query(
    `INSERT INTO team (id, owner_id, name, slug) VALUES
      ($1, $2, 'Directory team', 'DIRECTORY'), ($3, $4, 'Other team', 'OTHER');
    `,
    [ownTeam, owner.id, otherTeam, outside.id],
  );
  await db.query(
    `INSERT INTO team_user (team_id, user_id, team_role)
     VALUES ($1, $2, 'owner'), ($3, $4, 'owner'), ($1, $5, 'member'),
            ($1, $6, 'member'), ($1, $7, 'member'), ($1, $8, 'member'), ($1, $9, 'member')`,
    [ownTeam, owner.id, otherTeam, outside.id, peer.id, blocked.id, agent.id, unverified.id, alias],
  );
  await db.query('INSERT INTO "BlockedEmail" VALUES ($1)', [
    'directory-blocked@example.test',
  ]);
  await db.query('UPDATE "User" SET "isAgent"=true WHERE id=$1', [agent.id]);
  await db.query(
    'UPDATE macro_user_email_verification SET is_verified=false WHERE macro_user_id=$1',
    [unverified.subject],
  );
  const pictureId = '0190a3b4-1c2d-7e8f-9a0b-1c2d3e4f5a6b';
  const pictureUrl = `${origin}/static-file/file/${pictureId}`;
  await db.query(
    `INSERT INTO workspace_static_files.files
        (file_id, owner_id, content_type, file_name, s3_key, purpose, profile_subject, is_uploaded, sha256)
     VALUES ($1, $2, 'image/png', 'avatar.png', 'file/' || $1::uuid,
             'profile_picture', $3, true, decode(repeat('00', 32), 'hex'))`,
    [pictureId, peer.id, peer.subject],
  );
  await db.query(
    `INSERT INTO macro_user_info (macro_user_id, first_name, profile_picture, profile_picture_hash)
     VALUES ($1, 'Visible', $4, 'test-hash'),
            ($2, 'Private', '/static-file/file/not-visible', NULL),
            ($3, 'Self', 'https://external.example.test/avatar', NULL)`,
    [peer.subject, outside.subject, owner.subject, pictureUrl],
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
        url: pictureUrl,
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
  // The AI model policy is readable only through the writer.
  const model = 'mistral/mistral-large-4-0';
  assert.equal((await request('/auth/workspace/ai-models')).status, 503);
  assert.equal(
    (
      await request('/auth/workspace/ai-models', 'PUT', {
        allowed: [model],
        default: model,
      })
    ).status,
    503,
  );
});

test('only the current admin can send, list and cancel team invitations', async (t) => {
  const delivered = [];
  const { addTeam, addUser, db } = await workspace(t, {
    deliverInvite: async (to, link) => {
      delivered.push({ to, link });
    },
  });
  const owner = await addUser('inviting-owner@example.test');
  const admin = await addUser('inviting-admin@example.test');
  const member = await addUser('inviting-member@example.test');
  const outsider = await addUser('inviting-outside@example.test');
  const teamId = await addTeam(owner, [
    [admin, 'admin'],
    [member, 'member'],
  ]);
  const otherId = await addTeam(outsider);
  const email = 'recipient@example.test';
  const body = { invites: [{ email }] };
  assert.equal(
    (await member.request('/auth/team/invite', 'POST', body)).status,
    403,
  );
  assert.equal(
    (
      await admin.request('/auth/team/invite', 'POST', {
        ...body,
        team_id: otherId,
      })
    ).status,
    409,
  );
  assert.equal(
    (
      await admin.request('/auth/team/invite', 'POST', {
        ...body,
        is_agent: true,
      })
    ).status,
    422,
  );
  assert.equal(
    (
      await admin.request('/auth/team/invite', 'POST', {
        invites: [{ email: `${email}, other@example.test` }],
      })
    ).status,
    400,
  );
  assert.equal(
    (
      await admin.request('/auth/team/invite', 'POST', {
        invites: [{ email: member.email }],
      })
    ).status,
    409,
  );
  assert.equal(delivered.length, 0);

  const send = await admin.request('/auth/team/invite', 'POST', {
    team_id: teamId,
    invites: [{ email: email.toUpperCase() }, { email }],
  });
  assert.equal(send.status, 200);
  assert.equal(delivered.length, 1);
  const list = await (
    await owner.request(`/auth/team/invites?team_id=${teamId}`)
  ).json();
  assert.equal(list.invites.length, 1);
  const { id } = list.invites[0];
  assert.deepEqual(delivered, [
    { to: email, link: `${origin}/app/team-invite?id=${id}` },
  ]);
  assert.equal(list.invites[0].email, email);
  assert.equal(list.invites[0].team_role, 'member');
  assert.equal(list.invites[0].invited_by, admin.id);
  assert.equal(list.invites[0].is_agent, false);
  assert.ok(Date.parse(list.invites[0].last_sent_at));
  assert.equal(
    (await admin.request('/auth/team/invite', 'POST', body)).status,
    409,
  );
  assert.equal(delivered.length, 1);
  assert.equal((await member.request('/auth/team/invites')).status, 403);
  assert.equal(
    (await owner.request(`/auth/team/invites?team_id=${otherId}`)).status,
    409,
  );
  assert.deepEqual(
    await (await outsider.request('/auth/team/invites')).json(),
    { invites: [] },
  );
  const cancel = `/auth/team/invite/${id}`;
  assert.equal((await outsider.request(cancel, 'DELETE')).status, 404);
  assert.equal((await member.request(cancel, 'DELETE')).status, 403);
  assert.equal(
    (await admin.request(cancel, 'DELETE', undefined, { origin: undefined }))
      .status,
    403,
  );
  await db.query(`UPDATE team_user SET team_role='member' WHERE user_id=$1`, [
    admin.id,
  ]);
  assert.equal((await admin.request(cancel, 'DELETE')).status, 403);
  assert.equal((await owner.request(cancel, 'DELETE')).status, 204);
  assert.equal(
    (await db.query('SELECT 1 FROM team_invite WHERE id=$1', [id])).rowCount,
    0,
  );
});

test('invite delivery failure is not success and explicit resend preserves the pending invite', async (t) => {
  const failed = 'failure@example.test';
  const delivered = [];
  let unavailable = true;
  const { addTeam, addUser, db } = await workspace(t, {
    deliverInvite: async (address) => {
      if (unavailable && address === failed)
        throw new Error('SMTP test rejection');
      delivered.push(address);
    },
  });
  const owner = await addUser('sender@example.test');
  await addTeam(owner);
  const good = 'delivered@example.test';
  const invites = [{ email: good }, { email: failed }];
  const send = (entries) =>
    owner.request('/auth/team/invite', 'POST', { invites: entries });
  assert.equal((await send(invites)).status, 502);
  assert.deepEqual(delivered, [good]);
  const list = await (await owner.request('/auth/team/invites')).json();
  assert.equal(list.invites.length, 2);
  const failureId = list.invites.find((invite) => invite.email === failed).id;
  assert.equal((await send(invites)).status, 409);
  assert.deepEqual(delivered, [good]);
  await db.query(
    "UPDATE team_invite SET last_sent_at = now() - INTERVAL '10 minutes' WHERE id=$1",
    [failureId],
  );
  unavailable = false;
  assert.equal((await send([{ email: failed }])).status, 200);
  assert.deepEqual(delivered, [good, failed]);
  assert.equal(
    (await db.query('SELECT id FROM team_invite WHERE email=$1', [failed]))
      .rows[0].id,
    failureId,
  );
});

test('accept requires a live matching mailbox and a same-origin fetch, then joins the roster and auto-join channels', async (t) => {
  const { addTeam, addUser, browser, db, inbox } = await workspace(t, {
    deliverInvite: async () => {},
  });
  const owner = await addUser('join-owner@example.test');
  const recipient = await addUser('join-recipient@example.test');
  const outsider = await addUser('join-outsider@example.test');
  const notEnrolled = await addUser('unprovisioned@example.test', {
    session: false,
  });
  const teamId = await addTeam(owner);
  const autoJoin = randomUUID();
  const optIn = randomUUID();
  await db.query(
    `INSERT INTO comms_channels (id, team_id, auto_join_team)
    VALUES ($1, $3, true), ($2, $3, false)`,
    [autoJoin, optIn, teamId],
  );
  assert.equal(
    (
      await owner.request('/auth/team/invite', 'POST', {
        invites: [{ email: recipient.email }, { email: notEnrolled.email }],
      })
    ).status,
    200,
  );
  const list = await (
    await recipient.request('/auth/team/user/invites')
  ).json();
  assert.equal(list.invites.length, 1);
  const path = `/auth/team/join/${list.invites[0].id}`;
  assert.deepEqual(
    await (await outsider.request('/auth/team/user/invites')).json(),
    { invites: [] },
  );
  assert.equal((await outsider.request(path)).status, 404);
  assert.equal((await outsider.request(path, 'DELETE')).status, 404);
  assert.equal((await browser().request(path)).status, 401);
  assert.equal(
    (
      await recipient.request(path, 'GET', undefined, {
        origin: undefined,
        'sec-fetch-site': 'cross-site',
        'sec-fetch-mode': 'navigate',
        'sec-fetch-dest': 'document',
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await recipient.request(path, 'GET', undefined, {
        origin: undefined,
        'sec-fetch-site': undefined,
        'sec-fetch-mode': undefined,
        'sec-fetch-dest': undefined,
      })
    ).status,
    403,
  );
  assert.equal((await recipient.request('/auth/team')).status, 204);
  assert.equal(
    (
      await notEnrolled.request('/auth/login/passwordless', 'POST', {
        email: notEnrolled.email,
      })
    ).status,
    200,
  );
  assert.equal(inbox.has(notEnrolled.email), false);

  assert.equal(
    (await recipient.request(path, 'GET', undefined, { origin: undefined }))
      .status,
    204,
  );
  assert.equal((await recipient.request(path)).status, 404);
  assert.deepEqual(
    await (await recipient.request('/auth/team/user/invites')).json(),
    { invites: [] },
  );
  const team = await (await recipient.request('/auth/team')).json();
  assert.equal(team.team.id, teamId);
  assert.deepEqual(
    team.members.find((user) => user.user_id === recipient.id),
    {
      user_id: recipient.id,
      team_id: teamId,
      role: 'member',
      plan: 'premium',
    },
  );
  assert.equal(
    (await db.query('SELECT seat_count FROM team WHERE id=$1', [teamId]))
      .rows[0].seat_count,
    2,
  );
  assert.deepEqual(
    (
      await db.query(
        'SELECT channel_id, role FROM comms_channel_participants WHERE user_id=$1',
        [recipient.id],
      )
    ).rows,
    [{ channel_id: autoJoin, role: 'member' }],
  );
});

test('cancelled, expired and declined invitations cannot change membership', async (t) => {
  const { addTeam, addUser, db } = await workspace(t, {
    deliverInvite: async () => {},
  });
  const owner = await addUser('decline-owner@example.test');
  const revoked = await addUser('revoked-invite@example.test');
  const expired = await addUser('expired-invite@example.test');
  const decline = await addUser('declined-invite@example.test');
  await addTeam(owner);
  assert.equal(
    (
      await owner.request('/auth/team/invite', 'POST', {
        invites: [revoked, expired, decline].map(({ email }) => ({ email })),
      })
    ).status,
    200,
  );
  const invites = (await (await owner.request('/auth/team/invites')).json())
    .invites;
  const idFor = (user) => invites.find(({ email }) => email === user.email).id;
  assert.equal(
    (await owner.request(`/auth/team/invite/${idFor(revoked)}`, 'DELETE'))
      .status,
    204,
  );
  assert.equal(
    (await revoked.request(`/auth/team/join/${idFor(revoked)}`)).status,
    404,
  );
  await db.query(
    `UPDATE team_invite SET last_sent_at = now() - INTERVAL '8 days' WHERE id=$1`,
    [idFor(expired)],
  );
  assert.deepEqual(
    await (await expired.request('/auth/team/user/invites')).json(),
    { invites: [] },
  );
  assert.equal(
    (await expired.request(`/auth/team/join/${idFor(expired)}`)).status,
    404,
  );
  const route = `/auth/team/join/${idFor(decline)}`;
  assert.equal((await decline.request(route, 'DELETE')).status, 204);
  assert.equal((await decline.request(route)).status, 404);
  assert.equal((await db.query('SELECT 1 FROM team_user')).rowCount, 1);
});

test('joining refuses a demoted inviter, paid team and already assigned user without consuming the invite', async (t) => {
  const { addTeam, addUser, db } = await workspace(t, {
    deliverInvite: async () => {},
  });
  const owner = await addUser('blocked-invite-owner@example.test');
  const admin = await addUser('blocked-invite-admin@example.test');
  const recipient = await addUser('blocked-invite-recipient@example.test');
  const teamId = await addTeam(owner, [[admin, 'admin']]);
  const body = { invites: [{ email: recipient.email }] };
  assert.equal(
    (await admin.request('/auth/team/invite', 'POST', body)).status,
    200,
  );
  const {
    invites: [{ id }],
  } = await (await recipient.request('/auth/team/user/invites')).json();
  const path = `/auth/team/join/${id}`;
  await db.query(`UPDATE team_user SET team_role='member' WHERE user_id=$1`, [
    admin.id,
  ]);
  assert.equal((await recipient.request(path)).status, 409);
  await db.query(
    `UPDATE team SET subscription_id='test-subscription' WHERE id=$1`,
    [teamId],
  );
  assert.equal(
    (await owner.request('/auth/team/invite', 'POST', body)).status,
    422,
  );
  assert.equal((await recipient.request(path)).status, 422);
  await db.query('UPDATE team SET subscription_id=NULL WHERE id=$1', [teamId]);
  await addTeam(recipient);
  assert.equal((await recipient.request(path)).status, 409);
  assert.equal(
    (await db.query('SELECT 1 FROM team_invite WHERE id=$1', [id])).rowCount,
    1,
  );
  assert.equal(
    (await db.query('SELECT seat_count FROM team WHERE id=$1', [teamId]))
      .rows[0].seat_count,
    2,
  );
});

test('a failed channel join rolls back the membership, seat count and invite consumption', async (t) => {
  const { addTeam, addUser, db } = await workspace(t, {
    deliverInvite: async () => {},
  });
  const owner = await addUser('rollback-inviter@example.test');
  const recipient = await addUser('rollback-recipient@example.test');
  const teamId = await addTeam(owner);
  await db.query(
    'INSERT INTO comms_channels (id, team_id, auto_join_team) VALUES ($1,$2,true)',
    [randomUUID(), teamId],
  );
  await db.query(`CREATE FUNCTION reject_participation() RETURNS trigger LANGUAGE plpgsql AS
    'BEGIN RAISE EXCEPTION ''test rollback''; END';
    CREATE TRIGGER reject_participation BEFORE INSERT ON comms_channel_participants
    FOR EACH ROW EXECUTE FUNCTION reject_participation()`);
  assert.equal(
    (
      await owner.request('/auth/team/invite', 'POST', {
        invites: [{ email: recipient.email }],
      })
    ).status,
    200,
  );
  const {
    invites: [{ id }],
  } = await (await recipient.request('/auth/team/user/invites')).json();
  assert.equal((await recipient.request(`/auth/team/join/${id}`)).status, 503);
  assert.equal((await recipient.request('/auth/team')).status, 204);
  assert.equal(
    (await db.query('SELECT seat_count FROM team WHERE id=$1', [teamId]))
      .rows[0].seat_count,
    1,
  );
  assert.equal(
    (await db.query('SELECT 1 FROM team_invite WHERE id=$1', [id])).rowCount,
    1,
  );
});

test('concurrent acceptance cannot add the same account to two teams', async (t) => {
  const { addTeam, addUser, db } = await workspace(t, {
    deliverInvite: async () => {},
  });
  const first = await addUser('race-first@example.test');
  const second = await addUser('race-second@example.test');
  const recipient = await addUser('race-recipient@example.test');
  await addTeam(first);
  await addTeam(second);
  const body = { invites: [{ email: recipient.email }] };
  assert.equal(
    (await first.request('/auth/team/invite', 'POST', body)).status,
    200,
  );
  assert.equal(
    (await second.request('/auth/team/invite', 'POST', body)).status,
    200,
  );
  const { invites } = await (
    await recipient.request('/auth/team/user/invites')
  ).json();
  assert.equal(invites.length, 2);
  const responses = await Promise.all(
    invites.map(({ id }) => recipient.request(`/auth/team/join/${id}`)),
  );
  assert.deepEqual(responses.map(({ status }) => status).sort(), [204, 409]);
  assert.equal(
    (await db.query('SELECT 1 FROM team_user WHERE user_id=$1', [recipient.id]))
      .rowCount,
    1,
  );
  assert.equal(
    (
      await db.query('SELECT 1 FROM team_invite WHERE email=$1', [
        recipient.email,
      ])
    ).rowCount,
    1,
  );
});
