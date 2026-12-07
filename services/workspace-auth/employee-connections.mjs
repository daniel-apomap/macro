import { CompactEncrypt } from 'jose';
import { ImapFlow } from 'imapflow';
import nodemailer from 'nodemailer';
import { XMLParser } from 'fast-xml-parser';
import { onlyFields, RequestError } from './http.mjs';

// Credentials can leave the cluster only for the selected provider. Do not
// accept arbitrary service hosts, ports, redirect targets or TLS options.
// Adding or removing a provider also changes the calendar service's
// profiles, the egress policies and the web dialog (test/employees.test.mjs).
export const providers = {
  'zoho-eu': ['imappro.zoho.eu', 'smtppro.zoho.eu', 'calendar.zoho.eu'],
  'mailbox-org': ['imap.mailbox.org', 'smtp.mailbox.org', 'dav.mailbox.org'],
};

function password(value) {
  if (
    typeof value !== 'string' ||
    !value ||
    value.length > 512 ||
    /[\p{Cc}]/u.test(value)
  )
    throw new RequestError(400, 'Enter a provider-issued application password');
  return value;
}

export function connectionSettings(value) {
  const { provider, calendarUrl, mailPassword, calendarPassword } = onlyFields(
    value,
    ['provider', 'calendarUrl', 'mailPassword', 'calendarPassword']
  );
  if (
    typeof provider !== 'string' ||
    !Object.hasOwn(providers, provider) ||
    typeof calendarUrl !== 'string' ||
    calendarUrl.length > 1024
  )
    throw new RequestError(400, 'Invalid provider or calendar address');
  const trimmed = calendarUrl.trim();
  const url = URL.parse(
    /^[a-z][a-z0-9+.-]*:/i.test(trimmed) ? trimmed : `https://${trimmed}`
  );
  // A bare provider host means: find the account's calendar after sign-in.
  const discover =
    url?.origin === `https://${providers[provider][2]}` &&
    url.pathname === '/' &&
    !url.username &&
    !url.password &&
    !url.search &&
    !url.hash;
  if (
    !discover &&
    (!url ||
      url.origin !== `https://${providers[provider][2]}` ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      !url.pathname.startsWith('/caldav/'))
  )
    throw new RequestError(
      400,
      'Use the calendar collection URL from the selected EU provider'
    );
  return {
    provider,
    calendarUrl: discover ? null : url.href,
    mailPassword: password(mailPassword),
    calendarPassword: password(calendarPassword || mailPassword),
  };
}

const propfind = (props) =>
  `<?xml version="1.0"?><d:propfind xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:prop>${props}</d:prop></d:propfind>`;
const davProperties = propfind(
  '<d:resourcetype/><d:current-user-privilege-set/>'
);
const list = (value) =>
  value === undefined ? [] : Array.isArray(value) ? value : [value];

// PROPFIND that never leaves the provider's origin. One same-origin redirect
// is followed for /.well-known/caldav.
async function dav(settings, email, target, body, depth, redirects = 1) {
  const response = await fetch(target, {
    method: 'PROPFIND',
    redirect: 'manual',
    signal: AbortSignal.timeout(8000),
    headers: {
      Authorization: `Basic ${Buffer.from(`${email}:${settings.calendarPassword}`).toString('base64')}`,
      Depth: depth,
      'Content-Type': 'application/xml; charset=utf-8',
    },
    body,
  });
  if (response.status >= 300 && response.status < 400 && redirects > 0) {
    await response.body?.cancel();
    const next = sameOrigin(settings, response.headers.get('location'), target);
    return dav(settings, email, next, body, depth, redirects - 1);
  }
  if (response.status !== 207 || !response.body) {
    await response.body?.cancel();
    throw new Error('Calendar unavailable');
  }
  const chunks = [];
  let length = 0;
  for await (const chunk of response.body) {
    length += chunk.length;
    if (length > 65536) throw new Error('Unexpected calendar reply');
    chunks.push(chunk);
  }
  const xml = new XMLParser({
    removeNSPrefix: true,
    processEntities: false,
    ignoreAttributes: false,
  }).parse(Buffer.concat(chunks).toString('utf8'));
  return {
    base: target,
    resources: list(xml?.multistatus?.response).map((resource) => ({
      href: list(resource?.href)[0],
      props: Object.assign(
        {},
        ...list(resource?.propstat)
          .filter((p) => /\s200(?:\s|$)/.test(p.status))
          .map((p) => p.prop)
      ),
    })),
  };
}

function sameOrigin(settings, href, base) {
  const url = typeof href === 'string' ? URL.parse(href, base) : null;
  if (
    !url ||
    url.origin !== `https://${providers[settings.provider][2]}` ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  )
    throw new Error('Unexpected calendar reply');
  return url.href;
}

function writableCalendar(props) {
  const privileges = Object.assign(
    {},
    ...list(props['current-user-privilege-set']?.privilege)
  );
  return (
    Object.hasOwn(props.resourcetype ?? {}, 'calendar') &&
    (Object.hasOwn(privileges, 'read') || Object.hasOwn(privileges, 'all')) &&
    (['write', 'all'].some((k) => Object.hasOwn(privileges, k)) ||
      ['bind', 'unbind', 'write-content'].every((k) =>
        Object.hasOwn(privileges, k)
      ))
  );
}

// Each account's own calendar, relative to its calendar home.
const personalCalendar = { 'zoho-eu': 'events/' };

const href = (value) =>
  list(value?.href)[0] ?? (typeof value === 'string' ? value : undefined);

// Standard CalDAV discovery (RFC 6764 and RFC 4791): principal, calendar
// home, then the one writable event calendar in it.
async function discoverCalendar(settings, email) {
  const host = `https://${providers[settings.provider][2]}`;
  const root = await dav(
    settings,
    email,
    `${host}/.well-known/caldav`,
    propfind('<d:current-user-principal/>'),
    '0'
  );
  const principal = sameOrigin(
    settings,
    href(root.resources[0]?.props['current-user-principal']),
    root.base
  );
  const owner = await dav(
    settings,
    email,
    principal,
    propfind('<c:calendar-home-set/><c:schedule-inbox-URL/>'),
    '0'
  );
  const home = sameOrigin(
    settings,
    href(owner.resources[0]?.props['calendar-home-set']),
    principal
  );
  const calendars = (
    await dav(
      settings,
      email,
      home,
      propfind(
        '<d:resourcetype/><d:current-user-privilege-set/><c:supported-calendar-component-set/>'
      ),
      '1'
    )
  ).resources.filter(({ props }) => {
    const components = list(
      props['supported-calendar-component-set']?.comp
    ).map((c) => c?.['@_name'] ?? c?.name);
    return (
      writableCalendar(props) &&
      (components.length === 0 || components.includes('VEVENT'))
    );
  });
  const urls = calendars.map((c) => sameOrigin(settings, c.href, home));
  if (urls.length === 1) return urls[0];
  // Several writable calendars (for example shared group calendars): use the
  // scheduling default (RFC 6638), else the provider's personal calendar.
  const inbox = href(owner.resources[0]?.props['schedule-inbox-URL']);
  if (inbox) {
    const scheduling = await dav(
      settings,
      email,
      sameOrigin(settings, inbox, principal),
      propfind('<c:schedule-default-calendar-URL/>'),
      '0'
    ).catch(() => null);
    const fallback = href(
      scheduling?.resources[0]?.props['schedule-default-calendar-URL']
    );
    if (fallback && urls.includes(sameOrigin(settings, fallback, home)))
      return sameOrigin(settings, fallback, home);
  }
  const personal = personalCalendar[settings.provider];
  const named = personal
    ? urls.filter((u) => u === new URL(personal, home).href)
    : [];
  if (named.length === 1) return named[0];
  throw new Error('No single calendar');
}

async function checkCalendar(settings, email) {
  const { resources } = await dav(
    settings,
    email,
    settings.calendarUrl,
    davProperties,
    '0'
  );
  if (resources.length !== 1 || !writableCalendar(resources[0].props))
    throw new Error('Writable calendar unavailable');
}

export async function verifyEmployeeConnection(settings, email) {
  const [imapHost, smtpHost] = providers[settings.provider];
  const auth = { user: email, pass: settings.mailPassword };
  const imap = new ImapFlow({
    host: imapHost,
    port: 993,
    secure: true,
    auth,
    logger: false,
    connectionTimeout: 8000,
    greetingTimeout: 8000,
    socketTimeout: 8000,
    disableAutoIdle: true,
  });
  imap.on('error', () => {}); // Never log a provider transcript.
  try {
    await imap.connect();
    await imap.mailboxOpen('INBOX', { readOnly: true });
  } catch {
    throw new RequestError(
      422,
      'Inbox check failed. Check IMAP access and the mail app password.'
    );
  } finally {
    imap.close();
  }
  const smtp = nodemailer.createTransport({
    host: smtpHost,
    port: 465,
    secure: true,
    auth,
    connectionTimeout: 8000,
    greetingTimeout: 8000,
    socketTimeout: 8000,
  });
  try {
    await smtp.verify();
  } catch {
    throw new RequestError(
      422,
      'Outgoing mail check failed. Check SMTP access and the mail app password.'
    );
  } finally {
    smtp.close();
  }
  if (!settings.calendarUrl) {
    try {
      settings.calendarUrl = await discoverCalendar(settings, email);
    } catch {
      throw new RequestError(
        422,
        'No single writable calendar found. Enter the CalDAV collection URL from the provider.'
      );
    }
  }
  try {
    await checkCalendar(settings, email);
  } catch {
    throw new RequestError(
      422,
      'Calendar check failed. Check the collection URL, app password and write permission.'
    );
  }
}

// Ask the email service to create or reconnect the employee's IMAP inbox
// from the connection just saved. It reads and opens the sealed row itself;
// nothing secret crosses this call. Without a configured email service the
// saved connection stays unused, as before.
export function employeeMail(baseUrl, internalKey) {
  if (!baseUrl) return undefined;
  if (!internalKey)
    throw new Error('WORKSPACE_EMAIL_SERVICE_URL needs INTERNAL_API_KEY');
  const target = new URL('/internal/workspace-employees/mail', baseUrl);
  return async (email, teamId) => {
    let response;
    try {
      response = await fetch(target, {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(60000),
        headers: {
          'content-type': 'application/json',
          'x-internal-auth-key': internalKey,
        },
        body: JSON.stringify({ userId: `macro|${email}`, teamId }),
      });
    } catch {
      throw new RequestError(
        503,
        'The connection was saved, but Mail could not be set up yet. Save again to retry.'
      );
    }
    const body = await response.json().catch(() => ({}));
    if (response.ok) return body;
    if (response.status === 422)
      throw new RequestError(
        422,
        'The connection was saved, but the mail server refused the app password for Mail.'
      );
    throw new RequestError(
      503,
      'The connection was saved, but Mail could not be set up yet. Save again to retry.'
    );
  };
}

// Ask the email service to disconnect a departing employee's inbox. Best
// effort: the email service also disconnects inboxes without a saved
// connection or with a blocked address on its own within minutes.
export function employeeMailDisconnect(baseUrl, internalKey) {
  if (!baseUrl) return undefined;
  if (!internalKey)
    throw new Error('WORKSPACE_EMAIL_SERVICE_URL needs INTERNAL_API_KEY');
  const target = new URL('/internal/workspace-employees/mail/disconnect', baseUrl);
  return async (userId) => {
    try {
      const response = await fetch(target, {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(30000),
        headers: {
          'content-type': 'application/json',
          'x-internal-auth-key': internalKey,
        },
        body: JSON.stringify({ userId }),
      });
      await response.body?.cancel();
      if (!response.ok) console.warn('Mail disconnect deferred', response.status);
    } catch {
      console.warn('Mail disconnect deferred');
    }
  };
}

export async function protectEmployeeConnection(key, settings, subject, team) {
  if (!key || !/^[A-Za-z0-9+/]{43}=$/.test(key))
    throw new RequestError(
      503,
      'Employee credential encryption is not configured'
    );
  const token = await new CompactEncrypt(
    Buffer.from(JSON.stringify({ ...settings, subject, team }))
  )
    .setProtectedHeader({ alg: 'dir', enc: 'A256GCM' })
    .encrypt(Buffer.from(key, 'base64'));
  return Buffer.from(token);
}
