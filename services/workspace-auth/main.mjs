import http from 'node:http';
import { isIP } from 'node:net';
import { getMigrations } from 'better-auth/db/migration';
import pg from 'pg';
import { isSessionCheckPath, sessionCheckHeader } from './access-session.mjs';
import { agentDirectory } from './agent-directory.mjs';
import { authOptions, workspaceAuth } from './auth.mjs';
import { calendarService } from './calendar-connection.mjs';
import {
  employeeMail,
  employeeMailDisconnect,
} from './employee-connections.mjs';
import { enroll, offboard, retryOffboards } from './profile.mjs';
import {
  deliverEmployeeInvitation,
  deliverWorkspaceInvite,
  workspaceRelay,
} from './smtp.mjs';

function required(name) {
  const value = process.env[name];
  if (!value?.trim()) throw new Error(`Missing ${name}`);
  return value;
}

function secret(name) {
  const value = required(name);
  if (Buffer.byteLength(value) < 32)
    throw new Error(`${name} requires at least 32 bytes`);
  return value;
}

function databasePool(env, options = {}) {
  const pool = new pg.Pool({
    connectionString: required(env),
    max: 8,
    connectionTimeoutMillis: 5000,
    statement_timeout: 5000,
    ...options,
  });
  // An idle connection can fail outside any request. Let the next request
  // try a fresh connection and return an error if the database is still down.
  pool.on('error', () => console.error('Workspace database connection lost'));
  return pool;
}

function browserConfig(authDb) {
  const origin = required('BETTER_AUTH_URL');
  if (new URL(origin).origin !== origin || !origin.startsWith('https://'))
    throw new Error('BETTER_AUTH_URL must be the canonical HTTPS origin');
  return { origin, sessionSecret: secret('BETTER_AUTH_SECRET'), authDb };
}

const mode = process.argv[2];
const operator = mode === 'offboard' || mode === 'offboard-pending';
if (!operator && !['serve', 'migrate', 'enroll'].includes(mode))
  throw new Error('Expected serve, migrate, enroll, offboard or offboard-pending');
const authDb = databasePool('BETTER_AUTH_DATABASE_URL');
let macroDb;
let settingsDb;
try {
  if (mode === 'migrate') {
    // Only the operator runs migrations, never the web process on startup.
    await (await getMigrations(authOptions(browserConfig(authDb)))).runMigrations();
  } else {
    macroDb = databasePool(
      operator
        ? 'MACRO_OPERATOR_DATABASE_URL'
        : 'MACRO_PROFILE_DATABASE_URL',
    );
    if (operator) {
      const { disconnectParticipant } = await import('./offboard-rtc.mjs');
      const services = {
        disconnectParticipant,
        // Resolve optional mail settings only after the account is blocked.
        disconnectMail: async (userId) =>
          employeeMailDisconnect(
            process.env.WORKSPACE_EMAIL_SERVICE_URL,
            process.env.INTERNAL_API_KEY,
          )?.(userId),
      };
      if (mode === 'offboard-pending') {
        await retryOffboards(authDb, macroDb, services);
      } else {
        const [, , , subject, email] = process.argv;
        if (!subject || !email)
          throw new Error('Usage: offboard <Macro root UUID> <primary email>');
        await offboard(authDb, macroDb, subject, email.trim().toLowerCase(), services);
        console.log('Workspace sign-in removed');
      }
    } else if (mode === 'enroll') {
      const [, , , subject, email] = process.argv;
      if (!subject || !email)
        throw new Error(`Usage: ${mode} <Macro root UUID> <primary email>`);
      await enroll(authDb, macroDb, subject, email.trim().toLowerCase());
      console.log('Workspace sign-in enrolled');
    } else {
      const config = browserConfig(authDb);
      const { origin } = config;
      settingsDb = databasePool('MACRO_SETTINGS_DATABASE_URL', {
        max: 4,
        idle_in_transaction_session_timeout: 10000,
      });
      const relay = workspaceRelay(required('WORKSPACE_SMTP_URL'));
      const from = required('WORKSPACE_SMTP_FROM');
      const behindGateway = process.env.WORKSPACE_TRUST_GATEWAY === 'true';
      const accessSecret = secret('WORKSPACE_JWT_SECRET');
      if (accessSecret === config.sessionSecret)
        throw new Error('Use separate session and JWT secrets');
      // Optional: create employees' Mail inboxes in the email service.
      const connectMail = employeeMail(
        process.env.WORKSPACE_EMAIL_SERVICE_URL,
        process.env.INTERNAL_API_KEY,
      );
      // Optional: register their calendars with the calendar service. A
      // calendar account belongs to the employee's IMAP link.
      const calendar = calendarService(
        process.env.CALENDAR_SERVICE_INTERNAL_URL,
        process.env.WORKSPACE_CALENDAR_INTERNAL_API_KEY,
      );
      if (calendar && !connectMail)
        throw new Error(
          'CALENDAR_SERVICE_INTERNAL_URL needs WORKSPACE_EMAIL_SERVICE_URL',
        );
      const handle = workspaceAuth({
        ...config,
        macroDb,
        settingsDb,
        credentialKey: process.env.WORKSPACE_EMPLOYEE_CREDENTIAL_KEY,
        connectMail,
        calendar,
        disconnectMail: employeeMailDisconnect(
          process.env.WORKSPACE_EMAIL_SERVICE_URL,
          process.env.INTERNAL_API_KEY,
        ),
        featureProfiles: [
          ...(process.env.WORKSPACE_FEATURES_TASKS === 'true' ? ['tasks'] : []),
          ...(process.env.WORKSPACE_FEATURES_CRM_MERGE === 'true'
            ? ['crm_merge']
            : []),
        ],
        accessSecret,
        tenant: required('WORKSPACE_TENANT_ID'),
        audience: required('WORKSPACE_JWT_AUDIENCE'),
        deliver: (to, otp) =>
          relay.sendMail({
            from,
            to,
            subject: 'Workspace sign-in code',
            text: `Your sign-in code is ${otp}. It expires in five minutes.`,
          }),
        deliverInvite: (to, link) =>
          deliverWorkspaceInvite(relay, from, to, link),
        deliverEmployeeInvitation: (to, message) =>
          deliverEmployeeInvitation(relay, from, to, message),
      });
      const directory = process.env.WORKSPACE_DIRECTORY_ISSUER
        ? agentDirectory({
            reader: macroDb,
            origin,
            issuer: required('WORKSPACE_DIRECTORY_ISSUER'),
            publicKey: required('WORKSPACE_DIRECTORY_PUBLIC_KEY'),
          })
        : undefined;
      const options = { requestTimeout: 10000, maxHeaderSize: 16384 };
      const listen = (handler, isDirectory) => http.createServer(
        options,
        async (req, res) => {
          try {
            if (isDirectory && (req.headersDistinct.authorization?.length !== 1 || req.headers.cookie)) {
              res.writeHead(401, { 'cache-control': 'no-store' }).end();
              return;
            }
            let length = 0;
            const parts = [];
            for await (const chunk of req) {
              length += chunk.length;
              if (length > (isDirectory ? 65536 : 8192)) {
                res.writeHead(413).end();
                return;
              }
              parts.push(chunk);
            }
            const headers = new Headers();
            for (const name of [
              'origin',
              'cookie',
              'content-type',
              'authorization',
              'x-macro-code-execution',
              'sec-fetch-site',
              'sec-fetch-mode',
              'sec-fetch-dest',
            ]) {
              if (req.headers[name]) headers.set(name, req.headers[name]);
            }
            const sessionCheck =
              !isDirectory && req.method === 'GET' && isSessionCheckPath(req.url);
            if (sessionCheck) {
              if (length) {
                res.writeHead(401, { 'cache-control': 'no-store' }).end();
                return;
              }
              const tokens = req.headersDistinct[sessionCheckHeader];
              if (tokens?.length === 1)
                headers.set(sessionCheckHeader, tokens[0]);
            }
            // In gateway mode NetworkPolicy restricts traffic to the gateway.
            // Browser requests need its verified client IP for rate limiting.
            let peer = req.socket.remoteAddress;
            if (!isDirectory && behindGateway && req.url !== '/health' && !sessionCheck) {
              peer = req.headers['x-real-ip'];
              if (typeof peer !== 'string' || !isIP(peer)) {
                res.writeHead(400).end();
                return;
              }
            }
            const result = await handler(
              new Request(origin + req.url, {
                method: req.method,
                headers,
                body: length ? Buffer.concat(parts) : undefined,
              }),
              peer,
            );
            res.writeHead(result.status, {
              ...Object.fromEntries(result.headers),
              'set-cookie': result.headers.getSetCookie(),
            });
            res.end(await result.text());
          } catch {
            // Never log a code, token, address, connection string or request body.
            console.error('Workspace authentication request failed');
            res.writeHead(503, { 'cache-control': 'no-store' }).end();
          }
        },
      );
      // Separate listener so SDK tokens cannot reach browser or operator routes.
      const server = listen(handle, false);
      const privateServer = directory && listen(directory, true);
      await new Promise((resolve, reject) => {
        server.once('error', reject);
        privateServer?.once('error', reject);
        privateServer?.listen(8082, '0.0.0.0');
        server.listen(8080, '0.0.0.0');
        process.once('SIGTERM', resolve);
        process.once('SIGINT', resolve);
      }).finally(async () => {
        await Promise.all([server, privateServer].filter(Boolean).map(
          (listener) => new Promise((resolve) => listener.close(resolve)),
        ));
      });
      relay.close();
    }
  }
} finally {
  await Promise.all([authDb.end(), macroDb?.end(), settingsDb?.end()]);
}
