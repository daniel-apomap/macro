import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';
import {
  calendarService,
  calendarStatus,
  registerCalendar,
  removeCalendar,
} from '../calendar-connection.mjs';
import { connectionSettings, providers } from '../employee-connections.mjs';
import { connectEmployee, invitationLimiter } from '../employees.mjs';

const calendar = calendarService(
  'http://workspace-calendar.test:8080',
  'internal-test-key'
);
const linkId = '0190a3b4-1c2d-7e8f-9a0b-1c2d3e4f5a6b';
const accountUrl = `http://workspace-calendar.test:8080/internal/caldav/accounts/${linkId}`;
const settings = {
  provider: 'zoho-eu',
  calendarUrl: 'https://calendar.zoho.eu/caldav/abc/events/',
  mailPassword: 'mail-app-password',
  calendarPassword: 'calendar-app-password',
};
const registration = {
  linkId,
  userId: 'macro|employee@example.test',
  settings,
  email: 'employee@example.test',
};

test('connection settings keep only an allowlisted provider calendar and app passwords', () => {
  assert.deepEqual(
    connectionSettings({
      provider: 'zoho-eu',
      calendarUrl: ' calendar.zoho.eu ',
      mailPassword: 'mail-app-password',
    }),
    {
      provider: 'zoho-eu',
      calendarUrl: null,
      mailPassword: 'mail-app-password',
      calendarPassword: 'mail-app-password',
    }
  );
  assert.deepEqual(connectionSettings(settings), settings);
  for (const calendarUrl of [
    'dav.mailbox.org',
    'https://dav.mailbox.org/caldav/example',
  ]) {
    assert.throws(
      () =>
        connectionSettings({ ...settings, provider: 'mailbox-org', calendarUrl }),
      { status: 400, message: 'Invalid provider or calendar address' }
    );
  }
  for (const [connection, message] of [
    [
      { provider: 'other', calendarUrl: 'calendar.zoho.eu', mailPassword: 'p' },
      'Invalid provider or calendar address',
    ],
    [
      {
        provider: 'zoho-eu',
        calendarUrl: 'https://dav.mailbox.org/caldav/x',
        mailPassword: 'p',
      },
      'Use the calendar collection URL from the selected EU provider',
    ],
    [
      {
        provider: 'zoho-eu',
        calendarUrl: 'https://user:secret@calendar.zoho.eu/caldav/x',
        mailPassword: 'p',
      },
      'Use the calendar collection URL from the selected EU provider',
    ],
    [
      {
        provider: 'zoho-eu',
        calendarUrl: 'https://calendar.zoho.eu/other/x',
        mailPassword: 'p',
      },
      'Use the calendar collection URL from the selected EU provider',
    ],
    [
      {
        provider: 'zoho-eu',
        calendarUrl: 'calendar.zoho.eu',
        mailPassword: 'line\nbreak',
      },
      'Enter a provider-issued application password',
    ],
    [
      {
        provider: 'zoho-eu',
        calendarUrl: 'calendar.zoho.eu',
        mailPassword: 'p',
        port: 25,
      },
      'Unexpected request fields',
    ],
  ])
    assert.throws(() => connectionSettings(connection), { message });
});

test('registration sends the resolved calendar and calendar password to the calendar service', async (t) => {
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    requests.push({ url: String(url), init });
    return Response.json({
      generation: 1,
      state: 'valid',
      schedulingMode: 'server',
    });
  });
  assert.deepEqual(await registerCalendar(calendar, registration), {
    generation: 1,
    state: 'valid',
    schedulingMode: 'server',
  });
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, accountUrl);
  assert.equal(requests[0].init.method, 'PUT');
  assert.equal(
    requests[0].init.headers['x-internal-auth-key'],
    'internal-test-key'
  );
  assert.deepEqual(JSON.parse(requests[0].init.body), {
    userId: 'macro|employee@example.test',
    provider: 'zoho-eu',
    username: 'employee@example.test',
    password: 'calendar-app-password',
    collectionUrl: 'https://calendar.zoho.eu/caldav/abc/events/',
  });
});

test('calendar service rejections map to the employee dialog messages', async (t) => {
  let reply;
  t.mock.method(globalThis, 'fetch', async () => reply);
  const checkFailed =
    'Calendar check failed. Check the collection URL, app password and write permission.';
  for (const [status, code, expected] of [
    [422, 'caldav_rejected', [422, checkFailed]],
    [422, 'caldav_unreachable', [422, checkFailed]],
    [422, 'caldav_not_writable', [422, checkFailed]],
    [
      422,
      'caldav_origin',
      [422, 'Use the calendar collection URL from the selected EU provider'],
    ],
    [422, 'caldav_provider', [422, 'Invalid provider or calendar address']],
    [422, 'something_new', [503, 'Calendar service unavailable']],
    [409, 'link_missing', [503, 'Calendar service unavailable']],
    [500, undefined, [503, 'Calendar service unavailable']],
  ]) {
    reply = Response.json({ code }, { status });
    await assert.rejects(registerCalendar(calendar, registration), {
      status: expected[0],
      message: expected[1],
    });
  }
});

test('calendar errors never carry the password', async (t) => {
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    throw new Error(`connection refused while sending ${init.body}`);
  });
  const error = await registerCalendar(calendar, registration).catch((e) => e);
  assert.equal(error.status, 503);
  assert.equal(error.message, 'Calendar service unavailable');
  assert.doesNotMatch(
    JSON.stringify({
      message: error.message,
      stack: error.stack,
      cause: error.cause,
    }),
    /calendar-app-password/
  );
});

test('an unset calendar service URL skips the calendar, and a URL needs its key', async (t) => {
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => {
    throw new Error('unexpected call');
  });
  assert.equal(calendarService(undefined, 'internal-test-key'), undefined);
  assert.equal(calendarService('', undefined), undefined);
  assert.throws(() => calendarService('http://workspace-calendar:8080', ''), {
    message:
      'CALENDAR_SERVICE_INTERNAL_URL needs WORKSPACE_CALENDAR_INTERNAL_API_KEY',
  });
  assert.equal(await registerCalendar(undefined, registration), null);
  assert.equal(await calendarStatus(undefined, linkId), null);
  await removeCalendar(undefined, linkId);
  assert.equal(await calendarStatus(calendar, undefined), null);
  assert.equal(fetchMock.mock.callCount(), 0);
});

test('status and removal read and end the calendar account of the link', async (t) => {
  let reply;
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    requests.push([init.method, String(url)]);
    return reply;
  });
  reply = Response.json({
    state: 'valid',
    syncStatus: 'complete',
    lastSyncedAt: '2026-12-07T09:00:00Z',
    failure: null,
    schedulingMode: 'server',
    internal: 'not passed on',
  });
  assert.deepEqual(await calendarStatus(calendar, linkId), {
    state: 'valid',
    syncStatus: 'complete',
    lastSyncedAt: '2026-12-07T09:00:00Z',
    failure: null,
    schedulingMode: 'server',
  });
  reply = new Response(null, { status: 404 });
  assert.equal(await calendarStatus(calendar, linkId), null);
  reply = new Response(null, { status: 503 });
  await assert.rejects(calendarStatus(calendar, linkId), {
    status: 503,
    message: 'Calendar service unavailable',
  });

  reply = new Response(null, { status: 204 });
  await removeCalendar(calendar, linkId);
  reply = new Response(null, { status: 404 });
  await removeCalendar(calendar, linkId);
  reply = new Response(null, { status: 500 });
  await assert.rejects(removeCalendar(calendar, linkId), {
    status: 503,
    message: 'Calendar service unavailable',
  });
  assert.deepEqual(requests, [
    ['GET', accountUrl],
    ['GET', accountUrl],
    ['GET', accountUrl],
    ['DELETE', accountUrl],
    ['DELETE', accountUrl],
    ['DELETE', accountUrl],
  ]);

  await assert.rejects(removeCalendar(calendar, '../teams'), {
    status: 503,
  });
  assert.equal(requests.length, 6);
});

test('a saved connection connects mail first, then registers the calendar on its link', async (t) => {
  const steps = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    steps.push(['calendar', init.method, String(url)]);
    return Response.json({
      generation: 2,
      state: 'valid',
      schedulingMode: 'server',
    });
  });
  const ctx = {
    calendar,
    connectMail: async (email, teamId) => {
      steps.push(['mail', email, teamId]);
      return { linkId, syncGeneration: 3, grantGeneration: 3 };
    },
  };
  await connectEmployee(ctx, 'employee@example.test', 'team-id', settings);
  assert.deepEqual(steps, [
    ['mail', 'employee@example.test', 'team-id'],
    ['calendar', 'PUT', accountUrl],
  ]);

  // A mail failure stops before the calendar; saving again retries both.
  steps.length = 0;
  ctx.connectMail = async () => {
    throw new Error('mail unavailable');
  };
  await assert.rejects(
    connectEmployee(ctx, 'employee@example.test', 'team-id', settings),
    { message: 'mail unavailable' }
  );
  assert.deepEqual(steps, []);
});

test('the invitation limiter allows one send per employee and interval, and frees a failed one', () => {
  let now = 0;
  const limiter = invitationLimiter({ interval: 60_000, now: () => now });
  const employee = 'team:employee@example.test';
  assert.equal(limiter.take(employee), true);
  assert.equal(limiter.take(employee), false);
  // Another employee has their own slot.
  assert.equal(limiter.take('team:other@example.test'), true);
  now = 59_999;
  assert.equal(limiter.take(employee), false);
  now = 60_000;
  assert.equal(limiter.take(employee), true);
  // A failed delivery releases the slot for an immediate retry.
  limiter.release(employee);
  assert.equal(limiter.take(employee), true);

  // Memory stays bounded: once full, new targets wait for the interval.
  const full = invitationLimiter({ interval: 60_000, now: () => 0 });
  for (let index = 0; index < 1000; index += 1)
    assert.equal(full.take(`team:${index}@example.test`), true);
  assert.equal(full.take('team:late@example.test'), false);
});

test('employee choices and pilot egress match the workspace-auth allowlist', () => {
  const repo = new URL('../../../', import.meta.url);
  const read = (path) => {
    const file = new URL(path, repo);
    assert.ok(existsSync(file), `missing ${path}`);
    return readFileSync(file, 'utf8');
  };
  const expected = Object.keys(providers).sort();

  // The client also supports profiles that aren't offered for enrollment.
  const profiles = read(
    'crates/calendar/calendar_events/outbound/src/caldav/profiles.rs'
  );
  const profileHosts = new Map(
    [...profiles.matchAll(/\bid:\s*"([^"]+)",\s*host:\s*"([^"]+)"/g)].map(
      ([, id, host]) => [id, host]
    )
  );
  for (const [id, [, , host]] of Object.entries(providers))
    assert.equal(profileHosts.get(id), host, `CalDAV profile for ${id}`);

  const hosts = Object.values(providers);
  const calendarHosts = hosts.map(([, , host]) => host).sort();
  for (const [path, allowed] of [
    ['auth/employee-connections/egress.yaml', hosts.flat()],
    ['mail/provider-egress.yaml', hosts.flatMap(([imap, smtp]) => [imap, smtp])],
    ['calendar/provider-egress.yaml', calendarHosts],
  ]) {
    const policy = read(`infra/k8s/self-host/${path}`);
    const names = [...policy.matchAll(/matchName:\s*["']?([A-Za-z0-9.-]+)/g)];
    assert.deepEqual(
      names.map(([, host]) => host).sort(),
      allowed.toSorted(),
      path
    );
  }
  const config = read('infra/k8s/self-host/calendar/calendar.yaml');
  assert.deepEqual(
    /CALDAV_ALLOWED_ORIGINS: "([^"]+)"/.exec(config)?.[1].split(',').sort(),
    calendarHosts.map((host) => `https://${host}`)
  );
  assert.equal(
    /CALDAV_SCHEDULING_MODES: "([^"]+)"/.exec(config)?.[1],
    'https://calendar.zoho.eu=server'
  );

  const dialog = read(
    'apps/web/src/features/workspace-settings/employee-dialog.tsx'
  );
  const webProviders = /const PROVIDERS = \[([\s\S]*?)\] as const/.exec(dialog);
  assert.ok(webProviders, 'web PROVIDERS list');
  assert.deepEqual(
    [...webProviders[1].matchAll(/\bid:\s*'([^']+)'/g)]
      .map(([, id]) => id)
      .sort(),
    expected,
    'web employee dialog PROVIDERS'
  );
});
