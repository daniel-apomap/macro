// Copy into a disposable copy of services/workspace-auth before running.
// Exercise the same access-session module as the real workspace auth server.
import { readFileSync } from 'node:fs';
import pg from 'pg';
import {
  sessionCheckPath,
  sessionReadCheckPath,
  workspaceAccess,
} from './access-session.mjs';

const { PGSOCKET, PGPORT, DSS_JWT_SECRET_FILE } = process.env;
if (!PGSOCKET?.startsWith('/') || !PGPORT || !DSS_JWT_SECRET_FILE) {
  throw new Error('Set PGSOCKET, PGPORT and DSS_JWT_SECRET_FILE for the fixture');
}

const origin = 'https://workspace.example.test';
const endpoint = { host: PGSOCKET, port: Number(PGPORT) };
const authDb = new pg.Pool({
  ...endpoint,
  user: 'feature_auth_login',
  database: 'feature_auth',
});
const macroDb = new pg.Pool({
  ...endpoint,
  user: 'feature_profile',
  database: 'feature_macro',
});
const access = workspaceAccess({
  origin,
  tenant: 'local',
  audience: 'workspace-fixture',
  accessSecret: readFileSync(DSS_JWT_SECRET_FILE, 'utf8'),
  authDb,
  macroDb,
});

if (Bun.argv[2] === 'cookies') {
  const cookies = {};
  for (const [name, sequence] of Object.entries({ owner: 1, member: 2, outsider: 3 })) {
    const email = `table-${name}@example.test`;
    const subject = `10000000-0000-4000-8000-${String(sequence).padStart(12, '0')}`;
    const profile = { id: `macro|${email}`, email, subject, organizationId: null };
    const id = `fixture-${name}`;
    const { rows: [session] } = await authDb.query(
      'SELECT id, "userId", "expiresAt" FROM "session" WHERE id=$1',
      [id],
    );
    const signed = await access.sign(profile, session);
    if (!signed) throw new Error('Missing or expired disposable session');
    cookies[name] = `macro-access-token=${signed.token}`;
  }
  await authDb.end();
  console.log(JSON.stringify(cookies));
} else {
  Bun.serve({
    hostname: '127.0.0.1',
    port: 15981,
    fetch(req) {
      const path = new URL(req.url).pathname;
      if (req.method === 'GET' && (path === sessionCheckPath || path === sessionReadCheckPath)) {
        return access.check(req, path);
      }
      return new Response(null, { status: 404 });
    },
  });
}
