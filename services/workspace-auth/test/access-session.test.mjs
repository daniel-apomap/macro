import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import test from 'node:test';
import { betterAuth } from 'better-auth';
import { jwtVerify, SignJWT } from 'jose';
import { authOptions } from '../auth.mjs';
import { enroll } from '../profile.mjs';
import { addPrimary, origin, workspace } from './provisioned-workspace.mjs';

const email = 'session-member@example.test';
const path = '/_workspace/session/check';
const header = 'x-workspace-session-token';

async function fixture(t) {
  const { authDb, config, db, handle, inbox } = await workspace(t);
  const { subject } = await addPrimary(db, email);
  await db.query('UPDATE "User" SET "organizationId" = 17 WHERE id = $1', [
    `macro|${email}`,
  ]);
  await enroll(authDb, db, subject, email);

  const provider = betterAuth(authOptions(config));
  const key = new TextEncoder().encode(config.accessSecret);
  const request = (pathname, method = 'GET', headers, body) =>
    handle(
      new Request(origin + pathname, {
        method,
        headers,
        body: body ? JSON.stringify(body) : undefined,
      }),
      '127.0.0.1',
    );
  const post = (pathname, body, cookie = '', headers) =>
    request(
      pathname,
      'POST',
      {
        origin,
        cookie,
        'content-type': 'application/json',
        ...headers,
      },
      body,
    );
  const check = (token, otherHeaders) =>
    request(path, 'GET', {
      origin,
      ...(token !== undefined && { [header]: token }),
      ...otherHeaders,
    });
  const decode = async (token) =>
    (
      await jwtVerify(token, key, {
        issuer: origin,
        audience: config.audience,
        algorithms: ['HS256'],
      })
    ).payload;

  function credentials(res) {
    const cookies = res.headers
      .getSetCookie()
      .map((value) => value.split(';')[0]);
    const access = cookies.find((value) =>
      value.startsWith('macro-access-token='),
    );
    assert.ok(access);
    return {
      cookie: cookies.join('; '),
      token: access.slice('macro-access-token='.length),
      setCookies: res.headers.getSetCookie(),
    };
  }

  async function login(incomingCookie) {
    assert.equal(
      (await post('/auth/login/passwordless', { email })).status,
      200,
    );
    const code = inbox.get(email);
    assert.match(code, /^[0-9]{8}$/);
    const res = await post(
      '/auth/login/verify-code',
      { email, code },
      incomingCookie,
    );
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { authenticated: true });
    return credentials(res);
  }

  const getProviderSession = async (cookie) =>
    (
      await provider.api.getSession({
        headers: new Headers({ cookie }),
        query: { disableCookieCache: true, disableRefresh: true },
      })
    ).session;

  return {
    authDb,
    check,
    credentials,
    db,
    decode,
    getProviderSession,
    inbox,
    key,
    login,
    post,
    request,
    subject,
  };
}

test('OTP selects its own session and refresh signs the same row ID with the real expiry', async (t) => {
  const { authDb, check, credentials, decode, getProviderSession, login, post } =
    await fixture(t);
  await authDb.query(`
    CREATE FUNCTION cap_session() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN NEW."expiresAt" := statement_timestamp() + interval '2 minutes'; RETURN NEW; END
    $$;
    CREATE TRIGGER cap_session BEFORE INSERT OR UPDATE ON "session"
    FOR EACH ROW EXECUTE FUNCTION cap_session()
  `);
  const first = await login();
  const firstPayload = await decode(first.token);
  const firstSession = await getProviderSession(first.cookie);
  assert.equal(firstPayload.sid, firstSession.id);
  assert.ok(
    firstPayload.sid !== firstSession.token,
    'JWT must contain the row ID, not the session token',
  );
  assert.equal(
    firstPayload.exp,
    Math.floor(firstSession.expiresAt.getTime() / 1000),
  );

  // The old row is still the newest by both timestamps and is also the
  // incoming browser session. OTP must select neither shortcut.
  await authDb.query(
    `UPDATE "session" SET "createdAt" = now() + interval '1 hour',
    "updatedAt" = now() + interval '1 hour' WHERE id = $1`,
    [firstSession.id],
  );
  const second = await login(first.cookie);
  const secondSession = await getProviderSession(second.cookie);
  const secondPayload = await decode(second.token);
  assert.notEqual(secondPayload.sid, firstPayload.sid);
  assert.equal(secondPayload.sid, secondSession.id);
  assert.equal(
    secondPayload.exp,
    Math.floor(secondSession.expiresAt.getTime() / 1000),
  );

  const refreshed = await post('/auth/jwt/refresh', null, second.cookie);
  assert.equal(refreshed.status, 200);
  const { token } = credentials(refreshed);
  const freshPayload = await decode(token);
  const refreshedSession = await getProviderSession(second.cookie);
  assert.equal(freshPayload.sid, secondSession.id);
  assert.equal(
    freshPayload.exp,
    Math.floor(refreshedSession.expiresAt.getTime() / 1000),
  );
  assert.equal((await check(token)).status, 204);
});

test('only a read subrequest accepts a same-origin fetch without Origin', async (t) => {
  const { request, login, post } = await fixture(t);
  const reader = await login();
  const checkRead = '/_workspace/session/check-read';
  const headers = {
    [header]: reader.token,
    'sec-fetch-site': 'same-origin',
    'sec-fetch-mode': 'cors',
    'sec-fetch-dest': 'empty',
  };
  assert.equal((await request(checkRead, 'GET', headers)).status, 204);
  assert.equal((await request(path, 'GET', headers)).status, 401);
  for (const extra of [
    { origin: 'https://other.example.test' },
    { origin: 'null' },
    { 'sec-fetch-site': 'same-site' },
    { 'sec-fetch-site': 'cross-site' },
    { 'sec-fetch-mode': 'navigate' },
    { 'sec-fetch-dest': 'image' },
  ]) {
    assert.equal((await request(checkRead, 'GET', { ...headers, ...extra })).status, 401);
  }
  assert.equal((await request(checkRead, 'GET', { [header]: reader.token })).status, 401);
  assert.equal((await request(checkRead, 'POST', headers)).status, 404);
  assert.equal((await post('/auth/logout', {}, reader.cookie)).status, 200);
  assert.equal((await request(checkRead, 'GET', headers)).status, 401);
});

test('the verifier rejects both blocked sessions and revokes only the session that logs out', async (t) => {
  const { authDb, check, db, login, post } = await fixture(t);
  const first = await login();
  const second = await login();
  for (const { token } of [first, second]) {
    const res = await check(token);
    assert.equal(res.status, 204);
    assert.equal(await res.text(), '');
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.equal(res.headers.getSetCookie().length, 0);
  }
  await db.query('INSERT INTO "BlockedEmail" VALUES ($1)', [email]);
  assert.equal((await check(first.token)).status, 401);
  assert.equal((await check(second.token)).status, 401);
  assert.equal((await authDb.query('SELECT 1 FROM "session"')).rowCount, 2);
  await db.query('DELETE FROM "BlockedEmail" WHERE email = $1', [email]);
  assert.equal((await check(first.token)).status, 204);
  assert.equal((await post('/auth/logout', null, first.cookie)).status, 200);
  assert.equal((await check(first.token)).status, 401);
  assert.equal((await check(second.token)).status, 204);
});

test('the verifier accepts only one designated JWT and rejects conflicting claims', async (t) => {
  const { check, decode, key, login, request } = await fixture(t);
  const { token, cookie } = await login();
  assert.equal(
    (await check(undefined, { cookie, authorization: `Bearer ${token}` }))
      .status,
    401,
  );
  assert.equal(
    (await check(token, { authorization: 'Bearer unrelated' })).status,
    204,
  );
  assert.equal((await check(`Bearer ${token}`)).status, 401);
  assert.equal((await check(`${token}, ${token}`)).status, 401);
  assert.equal((await check('invalid')).status, 401);
  assert.equal((await request(path, 'GET', { [header]: token })).status, 401);
  assert.equal(
    (await check(token, { origin: 'https://other.example.test' })).status,
    401,
  );
  assert.equal(
    (await request(`/auth${path}`, 'GET', { [header]: token })).status,
    404,
  );
  assert.equal(
    (await request(`${path}?extra=1`, 'GET', { [header]: token })).status,
    404,
  );
  assert.equal((await request(path, 'POST', { [header]: token })).status, 404);

  const claims = await decode(token);
  const signed = (
    patch,
    protectedHeader = { alg: 'HS256', kid: 'workspace-session' },
  ) =>
    new SignJWT({ ...claims, ...patch })
      .setProtectedHeader(protectedHeader)
      .sign(key);
  const mismatches = [
    { sid: undefined },
    { sid: randomUUID() },
    { sub: randomUUID() },
    { email: 'not-the-session@example.test' },
    { macro_user_id: 'macro|different@example.test' },
    { root_macro_id: randomUUID() },
    { fusion_user_id: randomUUID() },
    { macro_organization_id: null },
    { macro_organization_id: undefined },
    { tid: 'other-tenant' },
    { iss: 'https://other.example.test' },
    { aud: 'other-audience' },
    { aud: [claims.aud, 'other-audience'] },
    { iat: Math.floor(Date.now() / 1000) + 60 },
    { iat: claims.iat - 301 },
    { exp: Math.floor(Date.now() / 1000) - 1 },
    { exp: undefined },
    { agent_id: randomUUID() },
  ];
  for (const patch of mismatches) {
    const res = await check(await signed(patch));
    assert.equal(res.status, 401, Object.keys(patch).join(', '));
    assert.equal(await res.text(), '');
  }
  assert.equal(
    (await check(await signed({}, { alg: 'HS256', kid: 'other-key' }))).status,
    401,
  );
  assert.equal(
    (await check(await signed({}, { alg: 'HS384', kid: 'workspace-session' })))
      .status,
    401,
  );
  const wrongKey = await new SignJWT(claims)
    .setProtectedHeader({ alg: 'HS256', kid: 'workspace-session' })
    .sign(randomBytes(32));
  assert.equal((await check(wrongKey)).status, 401);
});

test('the verifier rejects a shortened session expiry or changed profile binding', async (t) => {
  const { authDb, check, credentials, db, decode, login, post, subject } =
    await fixture(t);
  const { token, cookie } = await login();
  const { sid } = await decode(token);
  await authDb.query('UPDATE "user" SET "emailVerified" = false WHERE id = $1', [
    subject,
  ]);
  assert.equal((await check(token)).status, 401);
  await authDb.query('UPDATE "user" SET "emailVerified" = true WHERE id = $1', [
    subject,
  ]);
  await db.query(
    'UPDATE macro_user_email_verification SET is_verified = false WHERE macro_user_id = $1',
    [subject],
  );
  assert.equal((await check(token)).status, 401);
  await db.query(
    'UPDATE macro_user_email_verification SET is_verified = true WHERE macro_user_id = $1',
    [subject],
  );
  await db.query('UPDATE "User" SET macro_user_id = $1 WHERE id = $2', [
    randomUUID(),
    `macro|${email}`,
  ]);
  assert.equal((await check(token)).status, 401);
  await db.query('UPDATE "User" SET macro_user_id = $1 WHERE id = $2', [
    subject,
    `macro|${email}`,
  ]);
  await db.query(
    'UPDATE "User" SET "organizationId" = NULL WHERE macro_user_id = $1',
    [subject],
  );
  assert.equal((await check(token)).status, 401);
  const refreshed = credentials(await post('/auth/jwt/refresh', null, cookie));
  assert.equal((await decode(refreshed.token)).macro_organization_id, null);
  assert.equal((await check(refreshed.token)).status, 204);

  await authDb.query(
    `UPDATE "session" SET "expiresAt" = now() + interval '60 seconds' WHERE id = $1`,
    [sid],
  );
  assert.equal((await check(refreshed.token)).status, 401);
  await authDb.query(
    `UPDATE "session" SET "expiresAt" = now() - interval '1 second' WHERE id = $1`,
    [sid],
  );
  assert.equal((await check(refreshed.token)).status, 401);
});

test('session and profile database failures return an empty non-cacheable 503', async (t) => {
  const { authDb, check, db, login } = await fixture(t);
  const { token } = await login();
  assert.equal((await check(token)).status, 204);
  for (const [pool, table] of [
    [authDb, '"session"'],
    [db, '"User"'],
  ]) {
    await pool.query(`ALTER TABLE ${table} RENAME TO unavailable`);
    try {
      const res = await check(token);
      assert.equal(res.status, 503);
      assert.equal(await res.text(), '');
      assert.equal(res.headers.get('cache-control'), 'no-store');
      assert.equal(res.headers.getSetCookie().length, 0);
    } finally {
      await pool.query(`ALTER TABLE unavailable RENAME TO ${table}`);
    }
  }
  assert.equal((await check(token)).status, 204);
});

test('browser sign-in refuses other callers, unknown addresses, replayed codes and an unconfirmed sign-out', async (t) => {
  const { authDb, db, inbox, login, post, request, subject } = await fixture(t);
  await enroll(authDb, db, subject, email);
  await assert.rejects(() => enroll(authDb, db, randomUUID(), email));
  assert.equal((await post('/auth/jwt/refresh', null)).status, 401);
  assert.equal((await post('/auth/provider/sign-up/email', {})).status, 404);
  for (const headers of [
    { origin: 'https://other.example.test' },
    { 'x-macro-code-execution': '1' },
  ]) {
    const res = await post('/auth/login/passwordless', { email }, '', headers);
    assert.equal(res.status, 403);
  }
  const absent = { email: 'absent@example.test' };
  assert.equal((await post('/auth/login/passwordless', absent)).status, 200);
  assert.equal(inbox.size, 0);

  const { cookie, setCookies } = await login();
  assert.ok(
    setCookies.some(
      (value) =>
        value.startsWith('macro-access-token=') &&
        value.includes('HttpOnly') &&
        value.includes('Secure') &&
        value.includes('Path=/;'),
    ),
  );
  const replay = { email, code: inbox.get(email) };
  assert.equal((await post('/auth/login/verify-code', replay)).status, 401);
  const me = await request('/auth/user/legacy_user_permissions', 'GET', {
    cookie,
  });
  assert.equal(me.status, 200);
  assert.deepEqual((await me.json()).permissions, []);

  // A database policy that silently refuses the delete must not clear the
  // only credential the browser can use to retry the revocation.
  await authDb.query(`
    CREATE FUNCTION keep_session() RETURNS trigger LANGUAGE plpgsql AS 'BEGIN RETURN NULL; END';
    CREATE TRIGGER keep_session BEFORE DELETE ON "session"
    FOR EACH ROW EXECUTE FUNCTION keep_session()
  `);
  const refused = await post('/auth/logout', null, cookie);
  assert.equal(refused.status, 503);
  assert.equal(refused.headers.getSetCookie().length, 0);
});
