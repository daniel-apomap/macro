import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import test from 'node:test';
import { exportSPKI, generateKeyPair, SignJWT } from 'jose';
import { agentDirectory } from '../agent-directory.mjs';
import { calendarService } from '../calendar-connection.mjs';
import { offboard, retryOffboards } from '../profile.mjs';
import { addPrimary, origin, workspace, workspaceTeam } from './provisioned-workspace.mjs';

test('agent directory binds SDK reads to the live user and team, never browser settings', async (t) => {
  const { db, reader, member, admin, owner, enrollPerson, addTeam } = await workspaceTeam(t);
  const outside = await enrollPerson('outside@example.test');
  await addTeam(outside);
  await db.query(
    `INSERT INTO macro_user_info (macro_user_id, first_name) VALUES ($1,'Teammate'),($2,'Teammate')`,
    [admin.subject, outside.subject],
  );
  const { privateKey, publicKey } = await generateKeyPair('RS256');
  const issuer = 'test-harness';
  const read = agentDirectory({ reader, origin, issuer, publicKey: await exportSPKI(publicKey) });
  const sign = (claims = {}) => new SignJWT({
    macro_user_id: member.id,
    fusion_user_id: member.subject,
    agent_id: randomUUID(),
    ...claims,
  }).setProtectedHeader({ alg: 'RS256', kid: 'macro' })
    .setIssuer(issuer).setExpirationTime('60s').sign(privateKey);
  const token = await sign();
  const request = (path, body, credential = token) => read(new Request(origin + path, {
    method: body ? 'POST' : 'GET',
    headers: { authorization: `Bearer ${credential}`, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  }));
  assert.equal((await request('/user/me', undefined, 'invalid')).status, 401);
  assert.equal((await request('/user/me', undefined, await sign({ fusion_user_id: admin.subject }))).status, 401);
  assert.equal((await request('/user/me', undefined, await sign({ agent_scope: 'unknown' }))).status, 403);
  assert.equal((await request('/user/me', undefined, await sign({ artifact_id: randomUUID() }))).status, 403);
  assert.equal((await request('/auth/workspace/employees', {})).status, 404);
  assert.equal((await request('/user/me', {})).status, 404);
  assert.equal((await (await request('/user/me')).json()).user_id, member.id);
  const search = async () => (await (await request('/contacts/search?query=team')).json()).people;
  assert.deepEqual((await search()).map((p) => p.userId), [admin.id]);
  const names = await request('/user/get_names_with_email', {
    user_ids: [admin.id, outside.id],
  }, await sign({ agent_scope: 'dry_run' }));
  assert.deepEqual((await names.json()).names.map((p) => p.id), [admin.id]);
  const list = '/contacts/lists/teammates/members?limit=1';
  const first = await (await request(list)).json();
  const next = await (await request(`${list}&cursor=${first.nextCursor}`)).json();
  assert.deepEqual([...first.members, ...next.members], [admin.id, owner.id]);
  assert.equal(next.nextCursor, null);
  await db.query('INSERT INTO "BlockedEmail" VALUES ($1)', [admin.email]);
  assert.deepEqual(await search(), []);
  await db.query('DELETE FROM team_user WHERE user_id=$1', [member.id]);
  assert.equal((await request('/contacts/search?query=team')).status, 403);
  await db.query('UPDATE "User" SET "deactivatedAt"=now() WHERE id=$1', [member.id]);
  assert.equal((await request('/user/me')).status, 401);
});

test('an admin can create another admin and concurrent demotions cannot remove both', async (t) => {
  const { db, owner, admin } = await workspaceTeam(t, {
    employees: { credentialKey: randomBytes(32).toString('base64') },
  });
  const { team } = await (await admin.request('/auth/team')).json();
  const created = await admin.request('/auth/workspace/employees', 'POST', {
    teamId: team.id,
    requestId: randomUUID(),
    email: 'new-admin@example.test',
    firstName: 'New',
    lastName: 'Admin',
    role: 'admin',
    crmAccess: false,
  });
  assert.equal(created.status, 200);
  const demote = (actor, target) => actor.request('/auth/team', 'PATCH', {
    user_role_updates: [{ team_user_id: target.id, role: 'member' }],
  });
  const results = await Promise.all([demote(owner, admin), demote(admin, owner)]);
  assert.deepEqual(results.map((r) => r.status).sort(), [204, 403]);
  const { rows } = await db.query(
    `SELECT user_id,team_role FROM team_user WHERE team_role IN ('admin','owner')`,
  );
  assert.equal(rows.length, 2);
  assert.ok(rows.some((m) => m.team_role === 'admin' && m.user_id === 'macro|new-admin@example.test'));
  assert.ok(rows.some((m) => m.team_role === 'owner'));
});

test('account name writes the current primary profile and preserves omitted fields', async (t) => {
  const { enrollPerson } = await workspace(t);
  const { request, subject } = await enrollPerson('profile@example.test');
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
  const { enrollPerson } = await workspace(t);
  const { request } = await enrollPerson('preferences@example.test');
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
  const { enrollPerson, authDb, browser, db } = await workspace(t);
  const user = await enrollPerson('session@example.test');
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
  const { enrollPerson, addTeam, authDb, db } = await workspace(t);
  const owner = await enrollPerson('offboard@example.test');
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

test('offboarding revokes personal keys and links even if a live call must be retried', async (t) => {
  const { enrollPerson, db, authDb } = await workspace(t);
  const owner = await enrollPerson('leaving@example.test');
  const id = `macro|${owner.email}`;
  const call = randomUUID();
  await db.query('INSERT INTO "UserApiKey" VALUES ($1), ($2)', [id, 'other']);
  await db.query(
    `INSERT INTO call_meetings(user_id, channel_id) VALUES ($1, NULL), ($1, $2), ('other', NULL)`,
    [id, randomUUID()],
  );
  await db.query(`INSERT INTO calls VALUES ($1, 'open')`, [call]);
  await db.query(`INSERT INTO call_participants VALUES ($1, $2, NULL)`, [call, id]);
  const mail = [];
  const disconnectMail = async (user) => {
    mail.push(user);
  };
  const alias = 'linked@example.test';
  await db.query('INSERT INTO "User" (id, email, macro_user_id) VALUES ($1, $2, $3)', [
    `macro|${alias}`, alias, owner.subject,
  ]);
  for (const [subject, email] of [[randomUUID(), owner.email], [owner.subject, alias]]) {
    await assert.rejects(
      () => offboard(authDb, db, subject, email, { disconnectMail }),
      /No matching human primary profile/,
    );
  }
  assert.deepEqual(mail, []);
  assert.equal((await db.query('SELECT 1 FROM "BlockedEmail"')).rowCount, 0);
  await assert.rejects(
    () => offboard(authDb, db, owner.subject, owner.email, { disconnectMail }),
    /Retry/,
  );
  assert.deepEqual(mail, [id]);
  assert.deepEqual((await db.query('SELECT * FROM "UserApiKey"')).rows, [{ user_id: 'other' }]);
  assert.deepEqual(
    (await db.query('SELECT user_id, channel_id FROM call_meetings WHERE cancelled_at IS NOT NULL')).rows,
    [{ user_id: id, channel_id: null }],
  );
  const removed = [];
  await offboard(authDb, db, owner.subject, owner.email, {
    disconnectMail,
    disconnectParticipant: async (room, user) => {
      removed.push([room, user]);
    },
  });
  assert.deepEqual(mail, [id, id]);
  assert.deepEqual(removed, [['open', id]]);
});

test('employee offboarding enforces the browser, live team and database boundaries', async (t) => {
  const { db, reader, writer, enrollPerson, addTeam } = await workspace(t);
  const owner = await enrollPerson('owner@example.test');
  const admin = await enrollPerson('admin@example.test');
  const peer = await enrollPerson('peer@example.test');
  const member = await enrollPerson('member@example.test');
  const outsider = await enrollPerson('outsider@example.test');
  const teamId = await addTeam(owner, [[member, 'member'], [admin, 'admin'], [peer, 'admin']]);
  const other = await addTeam(outsider);
  const path = '/auth/workspace/employees/offboard';
  const body = { teamId, email: member.email };
  for (const headers of [{ origin: undefined }, { authorization: 'Bearer invalid' }, { 'x-macro-code-execution': '1' }]) {
    assert.equal((await admin.request(path, 'POST', body, headers)).status, 403);
  }
  assert.equal((await admin.request(path, 'POST', { ...body, subject: member.subject })).status, 400);
  assert.equal((await admin.request(path, 'POST', { ...body, teamId: other })).status, 409);
  for (const [actor, target] of [[member, admin], [admin, admin], [owner, owner],
    [admin, outsider]]) {
    assert.equal((await actor.request(path, 'POST', { teamId, email: target.email })).status, 403);
  }
  for (const role of [reader, writer]) {
    for (const sql of [
      'INSERT INTO "BlockedEmail" VALUES ($1)',
      'DELETE FROM "UserApiKey" WHERE user_id=$1',
      'UPDATE call_meetings SET cancelled_at=now() WHERE user_id=$1',
      'SELECT receipt FROM workspace_employees.pending_offboard WHERE email=$1',
    ]) await assert.rejects(role.query(sql, [member.email]), { code: '42501' });
  }
  const sql = 'SELECT * FROM workspace_employees.offboard($1,$2,$3,$4,$5)';
  const args = [admin.id, admin.subject, admin.email, teamId, peer.email];
  await assert.rejects(reader.query(sql, args), { code: '42501' });
  await assert.rejects(writer.query(sql, [member.id, member.subject, member.email, teamId, peer.email]), { code: 'WA403' });
  await assert.rejects(writer.query(
    "SELECT workspace_employees.revoke_offboard($1,'keys')", [randomUUID()],
  ), { code: 'WA409' });
  await db.query('UPDATE team SET paying=true WHERE id=$1', [teamId]);
  assert.equal((await admin.request(path, 'POST', body)).status, 422);
  await db.query('UPDATE team SET paying=false WHERE id=$1', [teamId]);
  await db.query('UPDATE "User" SET "isAgent"=true WHERE id=$1', [member.id]);
  assert.equal((await admin.request(path, 'POST', body)).status, 403);
  await db.query('UPDATE "User" SET "isAgent"=false WHERE id=$1', [member.id]);
  await addPrimary(db, 'member+separate@example.test');
  assert.equal((await admin.request(path, 'POST', body)).status, 409);
  await db.query("UPDATE team_user SET team_role='member' WHERE user_id=$1", [admin.id]);
  assert.equal((await admin.request(path, 'POST', body)).status, 403);
  assert.equal((await db.query('SELECT 1 FROM "BlockedEmail"')).rowCount, 0);
  assert.equal((await db.query('SELECT 1 FROM workspace_employees.pending_offboard')).rowCount, 0);
  assert.equal((await member.request('/auth/team')).status, 200);
  assert.equal((await owner.request(path, 'POST', { teamId, email: peer.email })).status, 200);
});

test('employee offboarding commits the block and team removal before independent cleanup', async (t) => {
  const mail = [];
  const calendar = [];
  const link = randomUUID();
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calendar.push([String(url), init.method]);
    return new Response(null, { status: 204 });
  });
  const { db, authDb, enrollPerson, addTeam } = await workspace(t, {
    employees: {
      calendar: calendarService('http://workspace-calendar.test:8080', 'test'),
      disconnectMail: async (id) => {
        mail.push(id);
        assert.equal((await db.query('SELECT 1 FROM "BlockedEmail" WHERE email=$1', [member.email])).rowCount, 1);
        assert.equal((await db.query('SELECT 1 FROM team_user WHERE user_id=$1', [id])).rowCount, 0);
      },
    },
  });
  const owner = await enrollPerson('owner@example.test');
  const admin = await enrollPerson('admin@example.test');
  const member = await enrollPerson('member@example.test');
  const teamId = await addTeam(owner, [[admin, 'admin'], [member, 'member']]);
  const channel = randomUUID();
  await db.query('INSERT INTO comms_channels(id,team_id) VALUES ($1,$2)', [channel, teamId]);
  await db.query("INSERT INTO comms_channel_participants(channel_id,user_id,role) VALUES ($1,$2,'member')", [channel, member.id]);
  await db.query(`INSERT INTO workspace_employees.account(user_id,team_id,subject,provider,calendar_url,sealed_credentials)
    VALUES ($1,$2,$3,'zoho-eu','https://example.test/','sealed')`, [member.id, teamId, member.subject]);
  await db.query(`INSERT INTO email_links(id,macro_id,email_address,provider)
    VALUES ($1,$2,$3,'IMAP')`, [link, member.id, member.email]);
  await db.query('INSERT INTO "UserApiKey" VALUES ($1), ($2)', [member.id, admin.id]);
  await db.query('INSERT INTO call_meetings(user_id,channel_id) VALUES ($1,NULL), ($1,$2), ($3,NULL)', [member.id, channel, admin.id]);
  const run = () => admin.request('/auth/workspace/employees/offboard', 'POST', { teamId, email: member.email });
  const response = await run();
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { cleanupPending: false });
  assert.equal((await run()).status, 403);
  assert.deepEqual(mail, [member.id]);
  assert.deepEqual(calendar, [[`http://workspace-calendar.test:8080/internal/caldav/accounts/${link}`, 'DELETE']]);
  assert.equal((await member.request('/auth/team')).status, 401);
  assert.equal((await authDb.query('SELECT 1 FROM "user" WHERE id=$1', [member.subject])).rowCount, 0);
  assert.equal((await authDb.query('SELECT 1 FROM session WHERE "userId"=$1', [member.subject])).rowCount, 0);
  assert.equal((await db.query('SELECT seat_count FROM team')).rows[0].seat_count, 2);
  assert.equal((await db.query('SELECT 1 FROM comms_channel_participants WHERE left_at IS NULL')).rowCount, 0);
  assert.equal((await db.query('SELECT 1 FROM workspace_employees.account')).rowCount, 0);
  assert.deepEqual((await db.query('SELECT * FROM "UserApiKey"')).rows, [{ user_id: admin.id }]);
  assert.deepEqual((await db.query('SELECT user_id,channel_id FROM call_meetings WHERE cancelled_at IS NOT NULL')).rows,
    [{ user_id: member.id, channel_id: null }]);
  assert.equal((await db.query('SELECT 1 FROM workspace_employees.pending_offboard')).rowCount, 0);
});

test('a live participant alone keeps offboarding pending; retries refuse a lifted block', async (t) => {
  const { db, authDb, enrollPerson, addTeam, offboardWorker } = await workspace(t);
  const worker = await offboardWorker();
  const owner = await enrollPerson('owner@example.test');
  const member = await enrollPerson('member@example.test');
  const teamId = await addTeam(owner, [[member, 'member']]);
  const call = randomUUID();
  await db.query("INSERT INTO calls VALUES ($1, 'active')", [call]);
  await db.query('INSERT INTO call_participants VALUES ($1,$2,NULL)', [call, member.id]);
  const response = await owner.request('/auth/workspace/employees/offboard', 'POST', { teamId, email: member.email });
  assert.equal(response.status, 202);
  assert.equal((await authDb.query('SELECT 1 FROM "user" WHERE id=$1', [member.subject])).rowCount, 0);
  await db.query('DELETE FROM "BlockedEmail" WHERE email=$1', [member.email]);
  await db.query('INSERT INTO "UserApiKey" VALUES ($1)', [member.id]);
  await db.query('UPDATE workspace_employees.pending_offboard SET retry_at=now()');
  const removed = [];
  await assert.rejects(retryOffboards(authDb, worker, {
    disconnectParticipant: async (room, id) => removed.push([room, id]),
  }), /incomplete/);
  assert.deepEqual(removed, []);
  assert.equal((await db.query('SELECT 1 FROM "UserApiKey"')).rowCount, 1);
  assert.equal((await db.query('SELECT 1 FROM "BlockedEmail"')).rowCount, 0);
});

test('offboarding retries a failed auth deletion and live calls only through the operator', async (t) => {
  const { db, authDb, enrollPerson, addTeam, offboardWorker } = await workspace(t);
  const worker = await offboardWorker();
  await assert.rejects(worker.query(`INSERT INTO "BlockedEmail" VALUES ('test@example.test')`), { code: '42501' });
  await assert.rejects(worker.query('DELETE FROM "UserApiKey"'), { code: '42501' });
  await assert.rejects(worker.query('UPDATE call_meetings SET cancelled_at=now()'), { code: '42501' });
  const owner = await enrollPerson('owner@example.test');
  const member = await enrollPerson('member@example.test');
  const teamId = await addTeam(owner, [[member, 'member']]);
  await authDb.query(`CREATE FUNCTION refuse_delete() RETURNS trigger LANGUAGE plpgsql AS
    'BEGIN RAISE EXCEPTION ''test refusal''; END';
    CREATE TRIGGER refuse_delete BEFORE DELETE ON "user" FOR EACH ROW EXECUTE FUNCTION refuse_delete()`);
  await db.query('INSERT INTO "UserApiKey" VALUES ($1)', [member.id]);
  await db.query('INSERT INTO call_meetings(user_id) VALUES ($1)', [member.id]);
  await db.query(`CREATE FUNCTION refuse_cancel() RETURNS trigger LANGUAGE plpgsql AS
    'BEGIN RAISE EXCEPTION ''test refusal''; END';
    CREATE TRIGGER refuse_cancel BEFORE UPDATE ON call_meetings FOR EACH ROW EXECUTE FUNCTION refuse_cancel()`);
  const call = randomUUID();
  await db.query("INSERT INTO calls VALUES ($1, 'active')", [call]);
  await db.query('INSERT INTO call_participants VALUES ($1,$2,NULL), ($1,$3,NULL)', [call, member.id, owner.id]);
  const response = await owner.request('/auth/workspace/employees/offboard', 'POST', { teamId, email: member.email });
  assert.equal(response.status, 202);
  assert.deepEqual(await response.json(), { cleanupPending: true });
  assert.equal((await member.request('/auth/team')).status, 401);
  assert.equal((await db.query('SELECT 1 FROM "UserApiKey"')).rowCount, 0);
  assert.equal((await authDb.query('SELECT 1 FROM session WHERE "userId"=$1', [member.subject])).rowCount, 1);
  assert.equal((await db.query('SELECT 1 FROM call_meetings WHERE cancelled_at IS NULL')).rowCount, 1);
  await db.query('DROP TRIGGER refuse_cancel ON call_meetings');
  await authDb.query('DROP TRIGGER refuse_delete ON "user"');
  await db.query('UPDATE workspace_employees.pending_offboard SET retry_at=now()');
  await assert.rejects(retryOffboards(authDb, worker, {}), /incomplete/);
  assert.equal((await authDb.query('SELECT 1 FROM session WHERE "userId"=$1', [member.subject])).rowCount, 0);
  assert.equal((await db.query('SELECT 1 FROM call_meetings WHERE cancelled_at IS NULL')).rowCount, 0);
  const removed = [];
  await db.query('UPDATE workspace_employees.pending_offboard SET retry_at=now()');
  const retry = () => retryOffboards(authDb, worker, {
    disconnectParticipant: async (room, id) => removed.push([room, id]),
  });
  await Promise.all([retry(), retry()]);
  assert.deepEqual(removed, [['active', member.id]]);
  assert.equal((await db.query('SELECT 1 FROM workspace_employees.pending_offboard')).rowCount, 0);
});

test('profile directory does not disclose unrelated, blocked, linked or unverified profiles', async (t) => {
  const { enrollPerson, db } = await workspace(t);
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
  const { addTeam, enrollPerson, db } = await workspace(t);
  const owner = await enrollPerson('roster-owner@example.test');
  const member = await enrollPerson('roster-member@example.test');
  const other = await enrollPerson('roster-outside@example.test');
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

test('admin handoff and role changes commit together and leave a live admin', async (t) => {
  const { db, reader, writer, owner, admin, member } = await workspaceTeam(t);
  const { team, members } = await (await admin.request('/auth/team')).json();
  assert.equal(members.filter((m) => m.role === 'admin').length, 2);
  const handoff = 'SELECT workspace_employees.take_ownership($1,$2,$3,$4,$5)';
  const args = [admin.id, admin.subject, admin.email, team.id, owner.id];
  await assert.rejects(reader.query(handoff, args), { code: '42501' });
  await assert.rejects(writer.query(handoff, [member.id, member.subject, member.email, team.id, owner.id]), { code: 'WA403' });
  await assert.rejects(writer.query('UPDATE team SET owner_id=$1', [admin.id]), { code: '42501' });

  const demote = (actor, ...ids) => actor.request('/auth/team', 'PATCH', {
    user_role_updates: ids.map((team_user_id) => ({ team_user_id, role: 'member' })),
  });
  assert.equal((await demote(admin, owner.id, 'macro|absent@example.test')).status, 409);
  assert.equal((await demote(admin, owner.id, admin.id)).status, 409);
  assert.equal((await db.query('SELECT owner_id FROM team')).rows[0].owner_id, owner.id);
  assert.equal((await demote(admin, owner.id)).status, 204);
  assert.equal((await demote(owner, admin.id)).status, 403);
  assert.equal((await demote(admin, admin.id)).status, 409);
  assert.equal((await db.query('SELECT owner_id FROM team')).rows[0].owner_id, admin.id);
  assert.equal((await admin.request('/auth/team')).status, 200);
});

test('removing or offboarding the technical owner transfers the binding to the acting admin', async (t) => {
  for (const offboarding of [false, true]) {
    const { db, owner, admin } = await workspaceTeam(t);
    const { team } = await (await admin.request('/auth/team')).json();
    const result = offboarding
      ? await admin.request('/auth/workspace/employees/offboard', 'POST', { teamId: team.id, email: owner.email })
      : await admin.request(`/auth/team/remove/${encodeURIComponent(owner.id)}`, 'DELETE');
    assert.equal(result.status, offboarding ? 200 : 204);
    const roster = await (await admin.request('/auth/team')).json();
    assert.equal(roster.team.owner_id, admin.id);
    assert.equal(roster.members.some((m) => m.user_id === owner.id), false);
    assert.equal((await db.query(`SELECT user_id FROM team_user WHERE team_role='owner'`)).rows[0].user_id, admin.id);
  }
});

test('team patch rechecks live roles and applies admin changes or a role batch atomically', async (t) => {
  const { addTeam, enrollPerson, db } = await workspace(t);
  const owner = await enrollPerson('patch-owner@example.test');
  const admin = await enrollPerson('patch-admin@example.test');
  const member = await enrollPerson('patch-member@example.test');
  const other = await addPrimary(db, 'patch-outside@example.test');
  const teamId = await addTeam(owner, [
    [admin, 'admin'],
    [member, 'member'],
  ]);
  await addTeam(other);
  const patch = (user, body) => user.request('/auth/team', 'PATCH', body);
  assert.equal((await patch(member, { language: 'fr' })).status, 403);
  assert.equal((await patch(admin, { name: 'Renamed' })).status, 204);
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
  assert.equal(unchanged.team.name, 'Renamed');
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

test('only the current admin can send, list and cancel team invitations', async (t) => {
  const delivered = [];
  const { addTeam, enrollPerson, db } = await workspace(t, {
    deliverInvite: async (to, link) => {
      delivered.push({ to, link });
    },
  });
  const owner = await enrollPerson('inviting-owner@example.test');
  const admin = await enrollPerson('inviting-admin@example.test');
  const member = await enrollPerson('inviting-member@example.test');
  const outsider = await enrollPerson('inviting-outside@example.test');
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
  const { addTeam, enrollPerson, db } = await workspace(t, {
    deliverInvite: async (address) => {
      if (unavailable && address === failed)
        throw new Error('SMTP test rejection');
      delivered.push(address);
    },
  });
  const owner = await enrollPerson('sender@example.test');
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
    "UPDATE team_invite SET last_sent_at = (now() AT TIME ZONE 'UTC') - INTERVAL '10 minutes' WHERE id=$1",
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
  const { addTeam, enrollPerson, browser, db, inbox } = await workspace(t, {
    deliverInvite: async () => {},
  });
  const owner = await enrollPerson('join-owner@example.test');
  const recipient = await enrollPerson('join-recipient@example.test');
  const outsider = await enrollPerson('join-outsider@example.test');
  const notEnrolled = await addPrimary(db, 'unprovisioned@example.test');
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
      await browser().request('/auth/login/passwordless', 'POST', {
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
  const { addTeam, enrollPerson, db } = await workspace(t, {
    deliverInvite: async () => {},
  });
  const owner = await enrollPerson('decline-owner@example.test');
  const revoked = await enrollPerson('revoked-invite@example.test');
  const expired = await enrollPerson('expired-invite@example.test');
  const decline = await enrollPerson('declined-invite@example.test');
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
  const { addTeam, enrollPerson, db } = await workspace(t, {
    deliverInvite: async () => {},
  });
  const owner = await enrollPerson('blocked-invite-owner@example.test');
  const admin = await enrollPerson('blocked-invite-admin@example.test');
  const recipient = await enrollPerson('blocked-invite-recipient@example.test');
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
  const { addTeam, enrollPerson, db } = await workspace(t, {
    deliverInvite: async () => {},
  });
  const owner = await enrollPerson('rollback-inviter@example.test');
  const recipient = await enrollPerson('rollback-recipient@example.test');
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
  const { addTeam, enrollPerson, db } = await workspace(t, {
    deliverInvite: async () => {},
  });
  const first = await enrollPerson('race-first@example.test');
  const second = await enrollPerson('race-second@example.test');
  const recipient = await enrollPerson('race-recipient@example.test');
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

test('a saved employee connection registers, reports and removes the calendar of its mail link', async (t) => {
  const calendarBase = 'http://workspace-calendar.test:8080';
  const linkId = randomUUID();
  const steps = [];
  let removal = 503;
  const realFetch = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (!String(url).startsWith(calendarBase)) return realFetch(url, init);
    steps.push([
      'calendar',
      init.method,
      String(url),
      init.headers['x-internal-auth-key'],
      init.body && JSON.parse(init.body),
    ]);
    if (init.method === 'PUT')
      return Response.json({
        generation: 1,
        state: 'unverified',
        schedulingMode: 'server',
      });
    if (init.method === 'GET')
      return Response.json({
        state: 'valid',
        syncStatus: 'complete',
        lastSyncedAt: '2026-12-07T09:00:00Z',
        failure: null,
        schedulingMode: 'server',
      });
    return new Response(null, { status: removal });
  });
  const provisioned = await workspace(t, {
    employees: {
      credentialKey: randomBytes(32).toString('base64'),
      // Verification resolves the calendar from the bare provider host.
      verifyConnection: async (settings) => {
        settings.calendarUrl = 'https://calendar.zoho.eu/caldav/abc/events/';
      },
      connectMail: async (email, teamId) => {
        steps.push(['mail', email, teamId]);
        await provisioned.db.query(
          `INSERT INTO email_links (id, macro_id, email_address, provider)
           VALUES ($1, $2, $3, 'IMAP') ON CONFLICT DO NOTHING`,
          [linkId, `macro|${email}`, email],
        );
        return { linkId, syncGeneration: 1, grantGeneration: 1 };
      },
      calendar: calendarService(calendarBase, 'internal-test-key'),
    },
  });
  const { addTeam, enrollPerson, db } = provisioned;
  const owner = await enrollPerson('calendar-owner@example.test');
  const employee = await enrollPerson('calendar-employee@example.test');
  const teamId = await addTeam(owner, [[employee, 'admin']]);
  const settings = () =>
    employee.request('/auth/workspace/employees/settings', 'POST', {
      teamId,
      email: employee.email,
    });
  assert.equal((await (await settings()).json()).calendarStatus, null);

  const saved = await employee.request(
    '/auth/workspace/employees/connection',
    'PUT',
    {
      teamId,
      email: employee.email,
      connection: {
        provider: 'zoho-eu',
        calendarUrl: 'calendar.zoho.eu',
        mailPassword: 'mail-app-password',
        calendarPassword: 'calendar-app-password',
      },
    },
  );
  assert.equal(saved.status, 200);
  const account = `${calendarBase}/internal/caldav/accounts/${linkId}`;
  assert.deepEqual(steps, [
    ['mail', employee.email, teamId],
    [
      'calendar',
      'PUT',
      account,
      'internal-test-key',
      {
        userId: employee.id,
        provider: 'zoho-eu',
        username: employee.email,
        password: 'calendar-app-password',
        collectionUrl: 'https://calendar.zoho.eu/caldav/abc/events/',
      },
    ],
  ]);

  const current = await settings();
  assert.equal(current.status, 200);
  assert.deepEqual(await current.json(), {
    provider: 'zoho-eu',
    calendarUrl: 'https://calendar.zoho.eu/caldav/abc/events/',
    loginPending: false,
    calendarStatus: {
      state: 'valid',
      syncStatus: 'complete',
      lastSyncedAt: '2026-12-07T09:00:00Z',
      failure: null,
      schedulingMode: 'server',
    },
  });

  // The calendar is ended before the removal commits: a failure keeps the
  // membership so the admin can retry.
  const remove = () =>
    owner.request(
      `/auth/team/remove/${encodeURIComponent(employee.id)}`,
      'DELETE',
    );
  steps.length = 0;
  assert.equal((await remove()).status, 503);
  assert.equal(
    (await db.query('SELECT 1 FROM team_user WHERE user_id=$1', [employee.id]))
      .rowCount,
    1,
  );
  removal = 204;
  assert.equal((await remove()).status, 204);
  assert.deepEqual(
    steps.map(([, method, url]) => [method, url]),
    [
      ['DELETE', account],
      ['DELETE', account],
    ],
  );
  assert.equal(
    (await db.query('SELECT 1 FROM team_user WHERE user_id=$1', [employee.id]))
      .rowCount,
    0,
  );
});

test('creating an employee sends the invitation in the team language and reports a failed delivery without undoing it', async (t) => {
  const sent = [];
  let relayDown = false;
  const { addTeam, authDb, db, enrollPerson } = await workspace(t, {
    employees: {
      deliverEmployeeInvitation: async (to, message) => {
        if (relayDown) throw new Error('SMTP test rejection');
        sent.push({ to, ...message });
      },
    },
  });
  const owner = await enrollPerson('inviting-employer@example.test');
  await db.query(
    `INSERT INTO macro_user_info (macro_user_id, first_name, last_name)
     VALUES ($1, 'Test', 'Owner')`,
    [owner.subject],
  );
  const teamId = await addTeam(owner);
  const create = (email, firstName) =>
    owner.request('/auth/workspace/employees', 'POST', {
      teamId,
      requestId: randomUUID(),
      email,
      firstName,
      lastName: 'Employee',
      role: 'member',
      crmAccess: false,
    });
  const hasLogin = async (email) =>
    (await authDb.query('SELECT 1 FROM "user" WHERE email = $1', [email]))
      .rowCount === 1;
  const onTeam = async (email) =>
    (
      await db.query('SELECT 1 FROM team_user WHERE user_id = $1', [
        `macro|${email}`,
      ])
    ).rowCount === 1;

  const created = await create('first-employee@example.test', 'Erika');
  assert.equal(created.status, 200);
  assert.deepEqual(await created.json(), { saved: true, invitation: 'sent' });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, 'first-employee@example.test');
  assert.equal(sent[0].subject, "You're invited to Test team on Macro");
  for (const line of [
    'Hello Erika,',
    'Test Owner invited you to the Test team team on Macro.',
    `Sign in: ${origin}/app/login`,
    'Your sign-in address: first-employee@example.test',
    'one-time sign-in code',
  ])
    assert.ok(sent[0].text.includes(line), line);
  assert.ok(await hasLogin('first-employee@example.test'));

  await db.query("UPDATE team SET language = 'de' WHERE id = $1", [teamId]);
  assert.equal(
    (await create('second-employee@example.test', 'Max')).status,
    200,
  );
  assert.equal(sent.length, 2);
  assert.equal(sent[1].subject, 'Einladung zu Test team bei Macro');
  for (const line of [
    'Hallo Max,',
    'Test Owner lädt Sie in das Team „Test team“ bei Macro ein.',
    `Anmelden: ${origin}/app/login`,
    'Ihre Anmeldeadresse: second-employee@example.test',
    'einmaligen Anmeldecode',
  ])
    assert.ok(sent[1].text.includes(line), line);

  // The relay failing leaves the created employee, login and membership.
  relayDown = true;
  const unsent = await create('third-employee@example.test', 'Lea');
  assert.equal(unsent.status, 200);
  assert.deepEqual(await unsent.json(), { saved: true, invitation: 'failed' });
  assert.equal(sent.length, 2);
  assert.ok(await onTeam('third-employee@example.test'));
  assert.ok(await hasLogin('third-employee@example.test'));

  // The failed attempt does not hold the resend limit.
  relayDown = false;
  const resent = await owner.request(
    '/auth/workspace/employees/invitation',
    'POST',
    { teamId, email: 'third-employee@example.test' },
  );
  assert.equal(resent.status, 200);
  assert.deepEqual(await resent.json(), { sent: true });
  assert.equal(sent.length, 3);
  assert.equal(sent[2].to, 'third-employee@example.test');
  assert.ok(sent[2].text.includes('Hallo Lea,'));

  // A removed employee's address can be added again and keeps its profile.
  const subjectOf = async (email) =>
    (
      await db.query('SELECT macro_user_id FROM "User" WHERE id = $1', [
        `macro|${email}`,
      ])
    ).rows[0]?.macro_user_id;
  const before = await subjectOf('second-employee@example.test');
  const removed = await owner.request(
    `/auth/team/remove/${encodeURIComponent('macro|second-employee@example.test')}`,
    'DELETE',
  );
  assert.equal(removed.status, 204);
  assert.ok(!(await onTeam('second-employee@example.test')));
  const again = await create('second-employee@example.test', 'Maxi');
  assert.equal(again.status, 200);
  assert.deepEqual(await again.json(), { saved: true, invitation: 'sent' });
  assert.ok(await onTeam('second-employee@example.test'));
  assert.equal(await subjectOf('second-employee@example.test'), before);
  assert.ok(await hasLogin('second-employee@example.test'));
  assert.equal(
    (
      await db.query(
        'SELECT first_name FROM macro_user_info WHERE macro_user_id = $1',
        [before],
      )
    ).rows[0].first_name,
    'Maxi',
  );
  // A current member's address is still refused.
  assert.equal((await create('first-employee@example.test', 'Erika')).status, 409);
});

test('only an admin who manages the employee can resend the invitation, once a minute per employee', async (t) => {
  let clock = Date.parse('2026-12-08T09:00:00Z');
  let relayDown = false;
  const sent = [];
  const { addTeam, db, enrollPerson } = await workspace(t, {
    employees: {
      deliverEmployeeInvitation: async (to, message) => {
        if (relayDown) throw new Error('SMTP test rejection');
        sent.push({ to, ...message });
      },
      invitationClock: () => clock,
    },
  });
  const owner = await enrollPerson('resend-owner@example.test');
  const admin = await enrollPerson('resend-admin@example.test');
  const otherAdmin = await enrollPerson('resend-other-admin@example.test');
  const member = await enrollPerson('resend-member@example.test');
  const employee = await enrollPerson('resend-employee@example.test');
  const outsider = await enrollPerson('resend-outsider@example.test');
  const teamId = await addTeam(owner, [
    [admin, 'admin'],
    [otherAdmin, 'admin'],
    [member, 'member'],
    [employee, 'member'],
  ]);
  const otherTeam = await addTeam(outsider);
  const resend = (actor, email, team = teamId) =>
    actor.request('/auth/workspace/employees/invitation', 'POST', {
      teamId: team,
      email,
    });

  // Members, other teams and non-teammates are
  // refused before anything is sent.
  assert.equal((await resend(member, employee.email)).status, 403);
  assert.equal((await resend(outsider, employee.email)).status, 409);
  assert.equal(
    (await resend(outsider, employee.email, otherTeam)).status,
    403,
  );
  assert.equal((await resend(admin, outsider.email)).status, 403);
  assert.equal((await resend(admin, 'not-a-teammate@example.test')).status, 403);
  assert.equal((await resend(admin, 'not an address')).status, 400);
  assert.equal(
    (
      await admin.request('/auth/workspace/employees/invitation', 'POST', {
        teamId,
        email: employee.email,
        extra: true,
      })
    ).status,
    400,
  );
  assert.equal(
    (
      await admin.request(
        '/auth/workspace/employees/invitation',
        'POST',
        { teamId, email: employee.email },
        { origin: undefined },
      )
    ).status,
    403,
  );
  assert.equal(sent.length, 0);

  // A human teammate without a login cannot sign in yet.
  const unenrolled = await addPrimary(db, 'resend-unenrolled@example.test');
  await db.query(
    "INSERT INTO team_user (team_id, user_id, team_role) VALUES ($1, $2, 'member')",
    [teamId, unenrolled.id],
  );
  const pending = await resend(owner, unenrolled.email);
  assert.equal(pending.status, 409);
  assert.deepEqual(await pending.json(), {
    message: 'Finish workspace login setup first',
  });
  assert.equal(sent.length, 0);

  assert.equal((await resend(admin, employee.email)).status, 200);
  assert.deepEqual(
    sent.map(({ to }) => to),
    [employee.email],
  );
  // Within the minute every admin is limited for this employee, not others.
  const limited = await resend(owner, employee.email);
  assert.equal(limited.status, 429);
  assert.deepEqual(await limited.json(), {
    message:
      'An invitation was sent a moment ago. Wait a minute before resending.',
  });
  assert.equal((await resend(owner, member.email)).status, 200);
  clock += 59_999;
  assert.equal((await resend(owner, employee.email)).status, 429);
  clock += 1;
  assert.equal((await resend(owner, employee.email)).status, 200);
  assert.deepEqual(
    sent.map(({ to }) => to),
    [employee.email, member.email, employee.email],
  );

  // A failed delivery is an error and frees the slot for a retry.
  clock += 60_000;
  relayDown = true;
  const failed = await resend(owner, employee.email);
  assert.equal(failed.status, 502);
  assert.deepEqual(await failed.json(), {
    message: 'The invitation could not be sent. Try again later.',
  });
  relayDown = false;
  assert.equal((await resend(owner, employee.email)).status, 200);
  assert.equal(sent.length, 4);

  // A removed teammate is no longer a target.
  clock += 60_000;
  await db.query('DELETE FROM team_user WHERE user_id = $1', [member.id]);
  assert.equal((await resend(owner, member.email)).status, 403);
  assert.equal(sent.length, 4);
  assert.equal((await resend(admin, otherAdmin.email)).status, 200);
});
