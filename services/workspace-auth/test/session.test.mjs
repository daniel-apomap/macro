import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { getMigrations } from 'better-auth/db/migration';
import { jwtVerify } from 'jose';
import pg from 'pg';
import { authOptions, workspaceAuth } from '../auth.mjs';
import { enroll, offboard } from '../profile.mjs';

test('enrolled primary profile signs in, refreshes and signs out without hosted identity services', async () => {
  const url = process.env.TEST_DATABASE_URL;
  assert.ok(url, 'set TEST_DATABASE_URL to a disposable PostgreSQL database');
  const scope = `auth_test_${randomBytes(6).toString('hex')}`;
  const db = new pg.Pool({
    connectionString: url,
    options: `-c search_path=${scope}`,
  });
  const subject = randomUUID();
  const email = 'member@example.test';
  const origin = 'https://workspace.example.test';
  const inbox = [];
  const config = {
    origin,
    tenant: 'local',
    audience: 'workspace-api',
    authDb: db,
    macroDb: db,
    sessionSecret: randomBytes(32).toString('hex'),
    accessSecret: randomBytes(32).toString('hex'),
    deliver: async (address, code) => {
      inbox.push({ address, code });
    },
  };
  const handle = workspaceAuth(config);
  const cookies = new Map();
  const cookieHeader = () =>
    [...cookies].map(([k, v]) => `${k}=${v}`).join('; ');
  function keep(response) {
    for (const c of response.headers.getSetCookie()) {
      const item = c.split(';')[0],
        eq = item.indexOf('=');
      cookies.set(item.slice(0, eq), item.slice(eq + 1));
    }
  }
  const request = (path, method, body, overrides = {}) =>
    handle(
      new Request(origin + path, {
        method,
        headers: {
          origin,
          cookie: cookieHeader(),
          'content-type': 'application/json',
          ...overrides,
        },
        body: body ? JSON.stringify(body) : undefined,
      }),
      '127.0.0.1',
    );
  try {
    await db.query(`CREATE SCHEMA ${scope}`);
    await db.query(
      readFileSync(new URL('./fixtures.sql', import.meta.url), 'utf8'),
    );
    await (await getMigrations(authOptions(config))).runMigrations();
    await db.query('INSERT INTO macro_user (id,email) VALUES ($1,$2)', [
      subject,
      email,
    ]);
    await db.query(
      'INSERT INTO "User" (id,email,macro_user_id) VALUES ($1,$2,$3)',
      [`macro|${email}`, email, subject],
    );
    await db.query(
      'INSERT INTO macro_user_email_verification VALUES ($1,$2,true)',
      [subject, email],
    );
    await enroll(db, db, subject, email);
    await enroll(db, db, subject, email);
    await assert.rejects(() => enroll(db, db, randomUUID(), email));
    assert.equal((await request('/auth/jwt/refresh', 'POST')).status, 401);
    assert.equal(
      (await request('/auth/provider/sign-up/email', 'POST', {})).status,
      404,
    );
    assert.equal(
      (
        await request(
          '/auth/login/passwordless',
          'POST',
          { email },
          { origin: 'https://other.example.test' },
        )
      ).status,
      403,
    );
    assert.equal(
      (
        await request(
          '/auth/login/passwordless',
          'POST',
          { email },
          { 'x-macro-code-execution': '1' },
        )
      ).status,
      403,
    );
    assert.equal(
      (
        await request('/auth/login/passwordless', 'POST', {
          email: 'absent@example.test',
        })
      ).status,
      200,
    );
    assert.equal(inbox.length, 0);
    const sent = await request('/auth/login/passwordless', 'POST', { email });
    assert.equal(sent.status, 200);
    assert.deepEqual(await sent.json(), { sent: true });
    assert.equal(inbox[0].address, email);
    const verified = await request('/auth/login/verify-code', 'POST', {
      email,
      code: inbox[0].code,
    });
    assert.equal(verified.status, 200);
    assert.deepEqual(await verified.json(), { authenticated: true });
    keep(verified);
    const { payload, protectedHeader } = await jwtVerify(
      cookies.get('macro-access-token'),
      new TextEncoder().encode(config.accessSecret),
      { issuer: origin, audience: config.audience, algorithms: ['HS256'] },
    );
    assert.ok(
      verified.headers
        .getSetCookie()
        .some(
          (c) =>
            c.startsWith('macro-access-token=') &&
            c.includes('HttpOnly') &&
            c.includes('Secure') &&
            c.includes('Path=/;'),
        ),
    );
    assert.equal(protectedHeader.kid, 'workspace-session');
    assert.equal(payload.fusion_user_id, subject);
    assert.equal(payload.macro_user_id, `macro|${email}`);
    assert.ok(payload.exp - payload.iat <= 300);
    assert.equal(
      (
        await request('/auth/login/verify-code', 'POST', {
          email,
          code: inbox[0].code,
        })
      ).status,
      401,
    );
    const me = await request('/auth/user/legacy_user_permissions', 'GET');
    assert.equal(me.status, 200);
    assert.deepEqual((await me.json()).permissions, []);
    assert.equal((await request('/auth/jwt/refresh', 'POST')).status, 200);
    await db.query('INSERT INTO "BlockedEmail" VALUES ($1)', [email]);
    assert.equal((await request('/auth/jwt/refresh', 'POST')).status, 401);
    await db.query('DELETE FROM "BlockedEmail" WHERE email=$1', [email]);
    await db.query('UPDATE "User" SET macro_user_id=$1 WHERE id=$2', [
      randomUUID(),
      `macro|${email}`,
    ]);
    assert.equal((await request('/auth/jwt/refresh', 'POST')).status, 401);
    await db.query('UPDATE "User" SET macro_user_id=$1 WHERE id=$2', [
      subject,
      `macro|${email}`,
    ]);
    const beforeLogout = cookieHeader();
    // Simulate a database policy silently refusing the delete. Don't clear the
    // only credential the browser can use to retry the revoke.
    await db.query(`CREATE FUNCTION keep_session() RETURNS trigger LANGUAGE plpgsql AS 'BEGIN RETURN NULL; END';
      CREATE TRIGGER keep_session BEFORE DELETE ON session FOR EACH ROW EXECUTE FUNCTION keep_session()`);
    const refused = await request('/auth/logout', 'POST');
    assert.equal(refused.status, 503);
    assert.equal(refused.headers.getSetCookie().length, 0);
    await db.query('DROP TRIGGER keep_session ON session');
    // A second browser session survives sign-out in the first one, but not
    // operator offboarding. Retrying a partial offboard must stay safe.
    await request('/auth/login/passwordless', 'POST', { email });
    const second = await request('/auth/login/verify-code', 'POST', {
      email,
      code: inbox.at(-1).code,
    });
    assert.equal(second.status, 200);
    const secondCookie = second.headers
      .getSetCookie()
      .map((cookie) => cookie.split(';')[0])
      .join('; ');
    assert.equal((await request('/auth/logout', 'POST')).status, 200);
    assert.equal(
      (
        await request('/auth/jwt/refresh', 'POST', null, {
          cookie: beforeLogout,
        })
      ).status,
      401,
    );
    const refreshSecond = () =>
      request('/auth/jwt/refresh', 'POST', null, { cookie: secondCookie });
    assert.equal((await refreshSecond()).status, 200);
    await assert.rejects(() => offboard(db, db, randomUUID(), email));
    assert.equal((await refreshSecond()).status, 200);
    await offboard(db, db, subject, email);
    await offboard(db, db, subject, email);
    assert.equal((await refreshSecond()).status, 401);
    await assert.rejects(() => enroll(db, db, subject, email));
  } finally {
    await db.query(`DROP SCHEMA ${scope} CASCADE`);
    await db.end();
  }
});
