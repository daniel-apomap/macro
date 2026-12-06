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

// Enrollment is an operator action, never an HTTP endpoint. Binding id to the
// workspace UUID prevents a deleted/recreated profile inheriting a session.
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
export async function offboard(authDb, operatorDb, subject, email) {
  const binding = await operatorDb.query(
    `WITH bound AS (
       SELECT email FROM "User" WHERE id=$1 AND macro_user_id=$2 AND email=$3 AND NOT "isAgent"
     ), block AS (
       INSERT INTO "BlockedEmail" (email) SELECT email FROM bound ON CONFLICT DO NOTHING
     )
     SELECT email FROM bound`,
    [`macro|${email}`, subject, email],
  );
  if (binding.rowCount !== 1)
    throw new Error('No matching human primary profile');
  await authDb.query('DELETE FROM "user" WHERE id=$1 AND email=$2', [
    subject,
    email,
  ]);
}
