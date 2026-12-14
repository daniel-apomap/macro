import { randomUUIDv7 } from 'node:crypto';
import { jsonObject, RequestError, uuidPattern } from './http.mjs';
import {
  calendarStatus,
  employeeMailLink,
  registerCalendar,
  removeCalendar,
} from './calendar-connection.mjs';
import {
  connectionSettings,
  protectEmployeeConnection,
} from './employee-connections.mjs';
import {
  addTeamMembership,
  normalizedAddress,
  requireUnbilledTeam,
} from './invitations.mjs';
import { transaction } from './macrodb.mjs';
import { enroll, finishEmployeeOffboard, primaryProfile, profileKey } from './profile.mjs';
import { employeeInvitation, invitationLanguage } from './smtp.mjs';
import { employeeCalendarLink, lockAdminTeam } from './team.mjs';

// Bounds memory if many targets are invited within one interval.
const maxTrackedInvitations = 1000;

// At most one invitation per employee and interval from each auth pod, so a
// repeated click or retry cannot flood an inbox. A failed send frees the slot
// so the admin can retry at once. The relay's own quota stays the backstop.
export function invitationLimiter({ interval = 60_000, now = Date.now } = {}) {
  const sent = new Map();
  return {
    take(key) {
      const time = now();
      for (const [entry, at] of sent)
        if (time - at >= interval) sent.delete(entry);
      if (sent.has(key) || sent.size >= maxTrackedInvitations) return false;
      sent.set(key, time);
      return true;
    },
    release(key) {
      sent.delete(key);
    },
  };
}

// The team, the inviting admin and the employee's first name, read after
// the membership has committed. Imported placeholder names read as absent.
async function invitationFields(ctx, teamId, email) {
  const {
    rows: [row],
  } = await ctx.reader.query(
    `SELECT t.name AS team, t.language AS team_language,
            actor.language AS actor_language,
            NULLIF(actor_info.first_name, 'N/A') AS actor_first,
            NULLIF(actor_info.last_name, 'N/A') AS actor_last,
            NULLIF(target_info.first_name, 'N/A') AS first_name
     FROM team t
     JOIN "User" actor ON actor.id = $2
     LEFT JOIN macro_user_info actor_info ON actor_info.macro_user_id = actor.macro_user_id
     LEFT JOIN "User" target ON target.id = $3
     LEFT JOIN macro_user_info target_info ON target_info.macro_user_id = target.macro_user_id
     WHERE t.id = $1`,
    [teamId, ctx.profile.id, `macro|${email}`]
  );
  if (!row) throw new Error('Invitation team not found');
  const inviter =
    [row.actor_first, row.actor_last]
      .map((part) => part?.trim())
      .filter(Boolean)
      .join(' ') || ctx.profile.email;
  return {
    language: invitationLanguage(row.team_language, row.actor_language),
    firstName: row.first_name?.trim() || undefined,
    inviter,
    team: row.team,
    signInUrl: `${ctx.origin}/app/login`,
    email,
  };
}

// Sends the sign-in invitation unless one went to this employee within the
// interval; returns whether it sent. Never hold a database lock across SMTP.
async function sendInvitation(ctx, teamId, email) {
  if (!ctx.deliverEmployeeInvitation || !ctx.invitations)
    throw new Error('Employee invitations are not configured');
  const key = `${teamId}:${email}`;
  if (!ctx.invitations.take(key)) return false;
  try {
    const message = employeeInvitation(
      await invitationFields(ctx, teamId, email)
    );
    await ctx.deliverEmployeeInvitation(email, message);
    return true;
  } catch (error) {
    ctx.invitations.release(key);
    throw error;
  }
}

// Only a login that exists can be signed in to; a pending enrollment cannot.
async function hasLogin(authDb, subject, email) {
  const { rowCount } = await authDb.query(
    'SELECT 1 FROM "user" WHERE id = $1 AND email = $2',
    [subject, email]
  );
  return rowCount === 1;
}

function name(value) {
  if (
    typeof value !== 'string' ||
    !value.trim() ||
    value.length > 100 ||
    /\p{Cc}/u.test(value)
  )
    throw new RequestError(400, 'Enter a first and last name');
  return value.trim();
}

async function admin(ctx, db, id) {
  if (typeof id !== 'string' || !uuidPattern.test(id))
    throw new RequestError(400, 'Invalid team');
  const { team, role } = await lockAdminTeam(db, ctx.profile, id);
  requireUnbilledTeam(team);
  return role;
}

async function editableMember(db, teamId, email, actorRole) {
  const {
    rows: [member],
  } = await db.query(
    `SELECT human.subject, member.team_role AS role
     FROM team_user member
     CROSS JOIN LATERAL (SELECT m.id AS subject ${primaryProfile} AND u.id = member.user_id) human
     WHERE member.user_id = $1 AND member.team_id = $2 FOR SHARE OF member`,
    [`macro|${email}`, teamId]
  );
  if (!member || (actorRole !== 'owner' && member.role !== 'member'))
    throw new RequestError(403, 'Cannot manage this employee');
  return member;
}

async function saved(db, email, teamId) {
  const {
    rows: [row],
  } = await db.query(
    `SELECT subject, creation_id, login_pending, provider, calendar_url
     FROM workspace_employees.account WHERE user_id = $1 AND team_id = $2`,
    [`macro|${email}`, teamId]
  );
  return row;
}

export async function offboardEmployee(ctx) {
  const { teamId, email: address } = await jsonObject(ctx.req, ['teamId', 'email']);
  const email = normalizedAddress(address);
  if (address !== email) throw new RequestError(400, 'Expected the exact primary address');
  const id = `macro|${email}`;
  if (id === ctx.profile.id) throw new RequestError(403, 'Cannot manage this employee');

  let job;
  try {
    job = await transaction(ctx.writer, async (db) => {
      const role = await admin(ctx, db, teamId);
      await editableMember(db, teamId, email, role);
      // Removal cascades to the sealed connection. Capture its link first,
      // but never keep the transaction open across a service request.
      const linkId = ctx.calendar ? await employeeCalendarLink(db, teamId, id) : undefined;
      const { rows: [row] } = await db.query(
        'SELECT subject, receipt FROM workspace_employees.offboard($1,$2,$3,$4,$5)',
        [...profileKey(ctx.profile), teamId, email],
      );
      return { ...row, email, linkId };
    });
  } catch (error) {
    if (error.code === 'WA403' || error.code === 'WA404')
      throw new RequestError(403, 'Cannot manage this employee');
    if (error.code === 'WA409' || error.code === 'WA422')
      throw new RequestError(409, 'Offboarding requires operator review');
    throw error;
  }

  try {
    const done = await finishEmployeeOffboard(ctx.authDb, ctx.writer, job, {
      disconnectMail: ctx.disconnectMail,
      disconnectCalendar: () => job.linkId && removeCalendar(ctx.calendar, job.linkId),
    });
    if (done) return [200, { cleanupPending: false }];
  } catch {
    console.error('Employee offboarding cleanup deferred');
  }
  // An active participant needs the private LiveKit operator job too.
  return [202, { cleanupPending: true }];
}

// Neither the API nor its DB login can return a credential envelope. A blank
// password isn't a request to reveal or reuse the previous provider's secret.
export async function employeeSettings(ctx) {
  const body = await jsonObject(ctx.req, ['teamId', 'email']);
  const email = normalizedAddress(body.email);
  const { row, linkId } = await transaction(ctx.writer, async (db) => {
    const role = await admin(ctx, db, body.teamId);
    await editableMember(db, body.teamId, email, role);
    const row = await saved(db, email, body.teamId);
    // Without a calendar service there is no calendar status to look up.
    const linkId =
      ctx.calendar && row?.provider
        ? await employeeMailLink(db, `macro|${email}`)
        : undefined;
    return { row, linkId };
  });
  return [
    200,
    {
      provider: row?.provider ?? null,
      calendarUrl: row?.calendar_url ?? null,
      loginPending: row?.login_pending ?? false,
      calendarStatus: await calendarStatus(ctx.calendar, linkId),
    },
  ];
}

async function saveConnection(db, teamId, email, subject, settings, sealed) {
  const { rowCount } = await db.query(
    `INSERT INTO workspace_employees.account (team_id,user_id,subject,provider,calendar_url,sealed_credentials)
     VALUES ($1,$2,$3,$4,$5,$6)
     ON CONFLICT (user_id) DO UPDATE SET provider=$4,calendar_url=$5,sealed_credentials=$6
     WHERE workspace_employees.account.team_id=$1 AND workspace_employees.account.subject=$3`,
    [
      teamId,
      `macro|${email}`,
      subject,
      settings.provider,
      settings.calendarUrl,
      sealed,
    ]
  );
  if (rowCount !== 1)
    throw new RequestError(409, 'Employee membership changed');
}

export async function updateConnection(ctx) {
  const body = await jsonObject(ctx.req, ['teamId', 'email', 'connection']);
  const email = normalizedAddress(body.email);
  const settings = connectionSettings(body.connection);
  const authorize = async (db) =>
    editableMember(db, body.teamId, email, await admin(ctx, db, body.teamId));
  const { subject } = await transaction(ctx.writer, authorize);
  // Verification may resolve the calendar URL, so seal afterwards.
  await ctx.verifyConnection(settings, email);
  const sealed = await protectEmployeeConnection(
    ctx.credentialKey,
    settings,
    subject,
    body.teamId
  );
  await transaction(ctx.writer, async (db) => {
    if ((await authorize(db)).subject !== subject)
      throw new RequestError(409, 'Employee changed');
    await saveConnection(db, body.teamId, email, subject, settings, sealed);
  });
  await connectEmployee(ctx, email, body.teamId, settings);
  return [200, { saved: true }];
}

// After the transaction commits, so the email service reads the new row.
// Mail goes first: its IMAP link is the calendar account's id. Both calls
// are idempotent, and every save registers the calendar again so the
// calendar service rebinds it to the link's current generations. A failure
// leaves the saved connection; saving again retries.
export async function connectEmployee(ctx, email, teamId, settings) {
  if (!ctx.connectMail) return;
  const { linkId } = await ctx.connectMail(email, teamId);
  await registerCalendar(ctx.calendar, {
    linkId,
    userId: `macro|${email}`,
    settings,
    email,
  });
}

export async function createEmployee(ctx) {
  const body = await jsonObject(ctx.req, [
    'teamId',
    'requestId',
    'email',
    'firstName',
    'lastName',
    'role',
    'crmAccess',
    'connection',
  ]);
  const email = normalizedAddress(body.email);
  const first = name(body.firstName),
    last = name(body.lastName);
  if (
    !uuidPattern.test(body.requestId) ||
    !['admin', 'member'].includes(body.role) ||
    typeof body.crmAccess !== 'boolean'
  )
    throw new RequestError(400, 'Invalid employee role or access');
  const authorize = async (db) => {
    const role = await admin(ctx, db, body.teamId);
    if (body.role === 'admin' && role !== 'owner')
      throw new RequestError(403, 'Only the owner can create an admin');
    const row = await saved(db, email, body.teamId);
    if (row && row.creation_id !== body.requestId)
      throw new RequestError(409, 'Employee already exists');
    return row;
  };
  // A removed employee's address rejoins their earlier profile.
  const { existing, removed } = await transaction(ctx.writer, async (db) => {
    const row = await authorize(db);
    if (row) return { existing: row };
    const {
      rows: [profile],
    } = await db.query(
      'SELECT workspace_employees.removed_profile($1) AS subject',
      [email]
    );
    return { removed: profile.subject };
  });
  const proposed = existing?.subject ?? removed ?? randomUUIDv7();
  const settings = body.connection
    ? connectionSettings(body.connection)
    : undefined;
  let sealed;
  if (settings && !existing) {
    await ctx.verifyConnection(settings, email);
    sealed = await protectEmployeeConnection(
      ctx.credentialKey,
      settings,
      proposed,
      body.teamId
    );
  }
  try {
    const row = await transaction(ctx.writer, async (db) => {
      const prior = await authorize(db);
      if (prior) return prior;
      await db.query(
        'SELECT workspace_employees.create_profile($1,$2,$3,$4,$5,$6)',
        [ctx.profile.subject, body.teamId, proposed, email, first, last]
      );
      await addTeamMembership(
        db,
        { id: body.teamId },
        `macro|${email}`,
        body.role,
        body.crmAccess
      );
      await db.query(
        `INSERT INTO workspace_employees.account(user_id,team_id,subject,creation_id,login_pending)
         VALUES($1,$2,$3,$4,true)`,
        [`macro|${email}`, body.teamId, proposed, body.requestId]
      );
      if (settings)
        await saveConnection(
          db,
          body.teamId,
          email,
          proposed,
          settings,
          sealed
        );
      return {
        subject: proposed,
        login_pending: true,
        provider: settings?.provider,
        calendar_url: settings?.calendarUrl,
      };
    });
    if (row.login_pending) {
      try {
        await finishLogin(ctx, email, body.teamId, row.subject);
      } catch (error) {
        if (error instanceof RequestError) throw error;
        throw new RequestError(
          503,
          'The employee was created but login setup did not finish. Retry, or use Mail and calendar on their roster row.'
        );
      }
    }
    // A retry connects what the first attempt saved: its provider and the
    // calendar its verification resolved.
    if (settings && row.provider === settings.provider)
      await connectEmployee(ctx, email, body.teamId, {
        ...settings,
        calendarUrl: row.calendar_url,
      });
    // Last, so only a finished creation invites. A failure never undoes it:
    // the response reports it and the roster row can resend.
    const invitation = await inviteAfterSetup(ctx, body.teamId, email);
    return [200, { saved: true, invitation }];
  } catch (e) {
    if (e.code === '23505' || e.code === 'WA409')
      throw new RequestError(409, 'Employee address is not available');
    if (e.code === 'WA403')
      throw new RequestError(403, 'Employee creation is not authorized');
    throw e;
  }
}

// The two databases cannot commit together. The roster receipt survives an
// auth database outage; retry enrollment only for that same bound subject.
// Returns whether this call finished a pending enrollment.
async function finishLogin(ctx, email, teamId, subject) {
  return transaction(ctx.writer, async (db) => {
    const role = await admin(ctx, db, teamId);
    const member = await editableMember(db, teamId, email, role);
    const account = await saved(db, email, teamId);
    if (
      account?.subject !== subject ||
      member.subject !== subject ||
      !account.creation_id
    )
      throw new RequestError(409, 'Employee membership changed');
    if (!account.login_pending) return false;
    await enroll(ctx.authDb, ctx.reader, subject, email);
    await db.query(
      `UPDATE workspace_employees.account SET login_pending=false WHERE user_id=$1 AND subject=$2`,
      [`macro|${email}`, subject]
    );
    return true;
  });
}

export async function retryLogin(ctx) {
  const body = await jsonObject(ctx.req, ['teamId', 'email']);
  const email = normalizedAddress(body.email);
  const { subject } = await transaction(ctx.writer, async (db) =>
    editableMember(db, body.teamId, email, await admin(ctx, db, body.teamId))
  );
  // Creation could not invite before the login existed; invite once it does.
  if (!(await finishLogin(ctx, email, body.teamId, subject)))
    return [200, { saved: true }];
  const invitation = await inviteAfterSetup(ctx, body.teamId, email);
  return [200, { saved: true, invitation }];
}

// 'sent' when the relay accepted the invitation, or one already went out
// within the interval (a retried request); 'failed' otherwise.
async function inviteAfterSetup(ctx, teamId, email) {
  try {
    await sendInvitation(ctx, teamId, email);
    return 'sent';
  } catch {
    // Never log the address, names or relay response.
    console.error('Employee invitation was not delivered');
    return 'failed';
  }
}

export async function resendInvitation(ctx) {
  const body = await jsonObject(ctx.req, ['teamId', 'email']);
  const email = normalizedAddress(body.email);
  const { subject } = await transaction(ctx.writer, async (db) =>
    editableMember(db, body.teamId, email, await admin(ctx, db, body.teamId))
  );
  if (!(await hasLogin(ctx.authDb, subject, email)))
    throw new RequestError(409, 'Finish workspace login setup first');
  let sent;
  try {
    sent = await sendInvitation(ctx, body.teamId, email);
  } catch {
    console.error('Employee invitation was not delivered');
    throw new RequestError(
      502,
      'The invitation could not be sent. Try again later.'
    );
  }
  if (!sent)
    throw new RequestError(
      429,
      'An invitation was sent a moment ago. Wait a minute before resending.'
    );
  return [200, { sent: true }];
}
