// A linked address is not a primary profile. Keep this predicate shared by
// sign-in, account writes and the team directory.
// Probe verification by its unique address, not by every alias of the root.
export const primaryProfile = `
  FROM "User" u
  JOIN macro_user m ON m.id = u.macro_user_id AND m.email = u.email
  JOIN LATERAL (
    SELECT macro_user_id, is_verified
    FROM macro_user_email_verification WHERE email = u.email OFFSET 0
  ) v ON v.macro_user_id = m.id
  WHERE u.id = 'macro|' || u.email AND v.is_verified AND NOT u."isAgent"
    AND u."deactivatedAt" IS NULL
    AND NOT EXISTS (
      SELECT 1 FROM "BlockedEmail" b
      WHERE b.email IN (u.email, regexp_replace(u.email, '[+][^@]*@', '@'))
    )`;

// Better Auth's subject and address must both still match MacroDB.
export const boundProfile = `
  ${primaryProfile} AND u.id = $1 AND m.id = $2::uuid AND u.email = $3`;

export function profileKey({ id, subject, email }) {
  return [id, subject, email];
}

const profileQuery = `
  SELECT u.id, u.email, u.name, u."group", u."tutorialComplete", u."hasChromeExt",
         u."aiDataConsent", u."createdAt", u."organizationId",
         m.id AS subject, m.has_trialed AS "hasTrialed",
         ARRAY(
           SELECT DISTINCT rp."permissionId"
           FROM "RolesOnUsers" ru
           JOIN "RolesOnPermissions" rp ON rp."roleId" = ru."roleId"
           WHERE ru."userId" = u.id
           ORDER BY rp."permissionId"
         ) AS permissions
  ${boundProfile}`;

export async function workspaceProfile(pool, subject, email) {
  const { rows } = await pool.query(profileQuery, [
    `macro|${email}`,
    subject,
    email,
  ]);
  return rows[0];
}

// The operator CLI and guarded employee creation enroll an exact subject;
// no endpoint may enroll an arbitrary caller-supplied UUID or existing email.
export async function enroll(authDb, macroDb, subject, email) {
  if (!(await workspaceProfile(macroDb, subject, email))) {
    throw new Error('No matching verified human primary profile');
  }
  const result = await authDb.query(
    `
    INSERT INTO "user" (id, email, name, "emailVerified", "createdAt", "updatedAt")
    VALUES ($1, $2, $2, false, now(), now())
    ON CONFLICT (id) DO UPDATE SET id = EXCLUDED.id WHERE "user".email = EXCLUDED.email
    RETURNING id`,
    [subject, email],
  );
  if (result.rowCount !== 1)
    throw new Error('Subject already bound to another email');
}

// Commit the block before touching the separate identity database. If the
// second database is down, active API sessions still lose access; retry the
// command to remove the login and its Better Auth sessions.
export async function offboard(
  authDb,
  operatorDb,
  subject,
  email,
  { disconnectParticipant, disconnectMail } = {},
) {
  const userId = `macro|${email}`;
  const binding = await operatorDb.query(
    `WITH bound AS (
       SELECT u.email FROM "User" u
       JOIN macro_user m ON m.id=u.macro_user_id AND m.email=u.email
       WHERE u.id=$1 AND u.macro_user_id=$2 AND u.email=$3 AND NOT u."isAgent"
     ), block AS (
       INSERT INTO "BlockedEmail" (email) SELECT email FROM bound ON CONFLICT DO NOTHING
     )
     SELECT email FROM bound`,
    [userId, subject, email],
  );
  if (binding.rowCount !== 1)
    throw new Error('No matching human primary profile');
  await revokeBlocked(authDb, subject, email, disconnectMail, [
    () => operatorDb.query('DELETE FROM "UserApiKey" WHERE user_id=$1', [userId]),
    () => operatorDb.query(
      `UPDATE call_meetings SET cancelled_at=now()
       WHERE user_id=$1 AND channel_id IS NULL AND cancelled_at IS NULL`,
      [userId],
    ),
    () => leaveCalls(operatorDb, userId, disconnectParticipant),
  ]);
}

// Only run after the MacroDB block commits. Start every cleanup even if a
// sibling throws synchronously. A failed mail request still has the sweep.
async function revokeBlocked(authDb, subject, email, disconnectMail, tasks) {
  const steps = [
    () => authDb.query('DELETE FROM "user" WHERE id=$1 AND email=$2', [subject, email]),
    async () => {
      if ((await disconnectMail?.(`macro|${email}`)) === false)
        throw new Error('Mail disconnect deferred');
    },
    ...tasks,
  ];
  const results = await Promise.allSettled(steps.map(async (run) => run()));
  const failed = results.filter((result) => result.status === 'rejected');
  if (failed.length)
    throw new AggregateError(
      failed.map((result) => result.reason),
      'Sign-in blocked. Retry offboarding to finish revocation.',
    );
}

async function leaveCalls(operatorDb, userId, disconnectParticipant) {
  const active = await operatorDb.query(
    `SELECT c.room_name FROM call_participants p
     JOIN calls c ON c.id=p.call_id
     WHERE p.user_id=$1 AND p.left_at IS NULL`,
    [userId],
  );
  for (const { room_name } of active.rows) {
    if (!disconnectParticipant) throw new Error('Active call requires LiveKit access');
    await disconnectParticipant(room_name, userId);
  }
}

// Neither the web login nor the scheduled job has general key/meeting writes.
export async function finishEmployeeOffboard(
  authDb, db, { subject, email, receipt }, { disconnectMail, disconnectParticipant, disconnectCalendar },
) {
  const revoke = async (step) => {
    const { rows: [row] } = await db.query(
      'SELECT workspace_employees.revoke_offboard($1,$2) AS done',
      [receipt, step],
    );
    return row.done;
  };
  await revokeBlocked(authDb, subject, email, disconnectMail, [
    () => revoke('keys'),
    () => revoke('links'),
    () => disconnectCalendar?.(),
    async () => {
      if (disconnectParticipant)
        await leaveCalls(db, `macro|${email}`, disconnectParticipant);
    },
  ]);
  // The HTTP login cannot acknowledge a live call. The operator can once
  // LiveKit has confirmed removal, even before its webhook updates MacroDB.
  if (!disconnectParticipant) return revoke('complete');
  await db.query('DELETE FROM workspace_employees.pending_offboard WHERE receipt=$1', [receipt]);
  return true;
}

// Operator job only. Lease a bounded batch so a crash retries and one
// unavailable dependency can't indefinitely starve newer requests. Never
// reinstate an operator-lifted block or follow an address to a new subject.
export async function retryOffboards(authDb, operatorDb, services) {
  const { rows } = await operatorDb.query(`
    WITH due AS (
      SELECT receipt FROM workspace_employees.pending_offboard
      WHERE retry_at <= now() ORDER BY retry_at, receipt LIMIT 10
      FOR UPDATE SKIP LOCKED
    )
    UPDATE workspace_employees.pending_offboard j SET retry_at = now() + interval '5 minutes'
    FROM due WHERE j.receipt = due.receipt
    RETURNING j.receipt, j.subject, j.email`);
  const results = await Promise.allSettled(rows.map(async ({ receipt, subject, email }) => {
    const binding = await operatorDb.query(
      `SELECT 1 FROM "User" u
       JOIN macro_user m ON m.id=u.macro_user_id AND m.email=u.email
       JOIN "BlockedEmail" b ON b.email=u.email
       WHERE u.id=$1 AND m.id=$2 AND u.email=$3 AND NOT u."isAgent"`,
      [`macro|${email}`, subject, email],
    );
    if (binding.rowCount !== 1) throw new Error('Blocked identity changed');
    const done = await finishEmployeeOffboard(authDb, operatorDb, { subject, email, receipt }, services);
    if (!done) throw new Error('Active call requires LiveKit access');
  }));
  if (results.some((result) => result.status === 'rejected'))
    throw new Error('Offboarding cleanup incomplete. Check the operator job and pending identities.');
}
