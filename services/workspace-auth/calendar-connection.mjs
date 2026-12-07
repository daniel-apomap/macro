import { RequestError, uuidPattern } from './http.mjs';

const unavailable = 'Calendar service unavailable';
const checkFailed =
  'Calendar check failed. Check the collection URL, app password and write permission.';

// The calendar service's 422 codes, answered with the employee dialog's
// existing messages (the web maps each message to its translation).
const rejections = {
  caldav_rejected: checkFailed,
  caldav_unreachable: checkFailed,
  caldav_not_writable: checkFailed,
  caldav_origin: 'Use the calendar collection URL from the selected EU provider',
  caldav_provider: 'Invalid provider or calendar address',
};

// Optional: without a calendar service URL the calendar ships dark, and
// registration and status are skipped.
export function calendarService(baseUrl, internalKey) {
  if (!baseUrl) return undefined;
  if (!internalKey)
    throw new Error(
      'CALENDAR_SERVICE_INTERNAL_URL needs WORKSPACE_CALENDAR_INTERNAL_API_KEY'
    );
  return { baseUrl: new URL(baseUrl).href, internalKey };
}

// The employee's IMAP inbox, chosen as the email service chooses the link it
// reconnects. Its id is also the employee's calendar account id.
export async function employeeMailLink(db, userId) {
  const {
    rows: [link],
  } = await db.query(
    `SELECT id FROM email_links
     WHERE lower(email_address) = lower($1) AND macro_id = $2 AND provider = 'IMAP'
       AND disconnect_requested_at IS NULL AND deleting_at IS NULL
     ORDER BY created_at, id
     LIMIT 1`,
    [userId.slice('macro|'.length), userId]
  );
  return link?.id;
}

// One call to `/internal/caldav/accounts/{linkId}`. Neither bodies nor
// transport errors are logged or passed on: the PUT body holds a password.
async function account(calendar, method, linkId, body) {
  if (typeof linkId !== 'string' || !uuidPattern.test(linkId))
    throw new RequestError(503, unavailable);
  try {
    const response = await fetch(
      new URL(`/internal/caldav/accounts/${linkId}`, calendar.baseUrl),
      {
        method,
        redirect: 'error',
        signal: AbortSignal.timeout(8000),
        headers: {
          'x-internal-auth-key': calendar.internalKey,
          ...(body ? { 'content-type': 'application/json' } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      }
    );
    const reply = await response.json().catch(() => null);
    return { status: response.status, reply };
  } catch {
    throw new RequestError(503, unavailable);
  }
}

// Hands the verified calendar login to the calendar service, which checks it
// again and (re)binds the account to the mail link. Idempotent: every save
// registers again.
export async function registerCalendar(
  calendar,
  { linkId, userId, settings, email }
) {
  if (!calendar) return null;
  const { status, reply } = await account(calendar, 'PUT', linkId, {
    userId,
    provider: settings.provider,
    username: email,
    password: settings.calendarPassword,
    collectionUrl: settings.calendarUrl,
  });
  if (status === 200 && reply) return reply;
  if (status === 422 && Object.hasOwn(rejections, reply?.code))
    throw new RequestError(422, rejections[reply.code]);
  throw new RequestError(503, unavailable);
}

// Stops synchronization and forgets the calendar password. An account that
// is already gone counts as removed.
export async function removeCalendar(calendar, linkId) {
  if (!calendar) return;
  const { status } = await account(calendar, 'DELETE', linkId);
  if (status !== 204 && status !== 404)
    throw new RequestError(503, unavailable);
}

export async function calendarStatus(calendar, linkId) {
  if (!calendar || !linkId) return null;
  const { status, reply } = await account(calendar, 'GET', linkId);
  if (status === 404) return null;
  if (status !== 200 || !reply) throw new RequestError(503, unavailable);
  const { state, syncStatus, lastSyncedAt, failure, schedulingMode } = reply;
  return { state, syncStatus, lastSyncedAt, failure, schedulingMode };
}
