import { CompactEncrypt } from 'jose';
import { ImapFlow } from 'imapflow';
import nodemailer from 'nodemailer';
import { XMLParser } from 'fast-xml-parser';
import { onlyFields, RequestError } from './http.mjs';

// Credentials can leave the cluster only for the selected provider. Do not
// accept arbitrary service hosts, ports, redirect targets or TLS options.
const providers = {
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
    ['provider', 'calendarUrl', 'mailPassword', 'calendarPassword'],
  );
  if (
    typeof provider !== 'string' ||
    !Object.hasOwn(providers, provider) ||
    typeof calendarUrl !== 'string' ||
    calendarUrl.length > 1024
  )
    throw new RequestError(400, 'Invalid provider or calendar address');
  const url = URL.parse(calendarUrl);
  if (
    !url ||
    url.origin !== `https://${providers[provider][2]}` ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !url.pathname.startsWith('/caldav/')
  )
    throw new RequestError(
      400,
      'Use the calendar collection URL from the selected EU provider',
    );
  return {
    provider,
    calendarUrl: url.href,
    mailPassword: password(mailPassword),
    calendarPassword: password(calendarPassword || mailPassword),
  };
}

const davProperties = `<?xml version="1.0"?><d:propfind xmlns:d="DAV:"><d:prop><d:resourcetype/><d:current-user-privilege-set/></d:prop></d:propfind>`;
const list = (value) =>
  value === undefined ? [] : Array.isArray(value) ? value : [value];

async function checkCalendar(settings, email) {
  const response = await fetch(settings.calendarUrl, {
    method: 'PROPFIND',
    redirect: 'error',
    signal: AbortSignal.timeout(8000),
    headers: {
      Authorization: `Basic ${Buffer.from(`${email}:${settings.calendarPassword}`).toString('base64')}`,
      Depth: '0',
      'Content-Type': 'application/xml; charset=utf-8',
    },
    body: davProperties,
  });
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
  }).parse(Buffer.concat(chunks).toString('utf8'));
  const resources = list(xml?.multistatus?.response);
  if (resources.length !== 1) throw new Error('Unexpected calendar reply');
  const [resource] = resources;
  const props = Object.assign(
    {},
    ...list(resource?.propstat)
      .filter((p) => /\s200(?:\s|$)/.test(p.status))
      .map((p) => p.prop),
  );
  const privileges = Object.assign(
    {},
    ...list(props['current-user-privilege-set']?.privilege),
  );
  if (
    !Object.hasOwn(props.resourcetype ?? {}, 'calendar') ||
    (!Object.hasOwn(privileges, 'read') && !Object.hasOwn(privileges, 'all')) ||
    (!['write', 'all'].some((k) => Object.hasOwn(privileges, k)) &&
      !['bind', 'unbind', 'write-content'].every((k) =>
        Object.hasOwn(privileges, k),
      ))
  )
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
      'Inbox check failed. Check IMAP access and the mail app password.',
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
      'Outgoing mail check failed. Check SMTP access and the mail app password.',
    );
  } finally {
    smtp.close();
  }
  try {
    await checkCalendar(settings, email);
  } catch {
    throw new RequestError(
      422,
      'Calendar check failed. Check the collection URL, app password and write permission.',
    );
  }
}

export async function protectEmployeeConnection(key, settings, subject, team) {
  if (!key || !/^[A-Za-z0-9+/]{43}=$/.test(key))
    throw new RequestError(
      503,
      'Employee credential encryption is not configured',
    );
  const token = await new CompactEncrypt(
    Buffer.from(JSON.stringify({ ...settings, subject, team })),
  )
    .setProtectedHeader({ alg: 'dir', enc: 'A256GCM' })
    .encrypt(Buffer.from(key, 'base64'));
  return Buffer.from(token);
}
