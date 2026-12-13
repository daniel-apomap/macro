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
  // Each revocation is independent and repeatable. A failed cleanup must
  // neither undo the block nor prevent other credentials being revoked.
  const revokeLinks = operatorDb.query(
    `UPDATE call_meetings SET cancelled_at=now()
     WHERE user_id=$1 AND channel_id IS NULL AND cancelled_at IS NULL`,
    [userId],
  );
  const leaveCalls = async () => {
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
  };
  const results = await Promise.allSettled([
    authDb.query('DELETE FROM "user" WHERE id=$1 AND email=$2', [subject, email]),
    operatorDb.query('DELETE FROM "UserApiKey" WHERE user_id=$1', [userId]),
    revokeLinks,
    leaveCalls(),
    disconnectMail?.(userId),
  ]);
  const failed = results.filter((result) => result.status === 'rejected');
  if (failed.length)
    throw new AggregateError(
      failed.map((result) => result.reason),
      'Sign-in blocked. Retry offboarding to finish revocation.',
    );
}
