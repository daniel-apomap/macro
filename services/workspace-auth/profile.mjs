import { readFileSync } from 'node:fs';

const profileQuery = readFileSync(
  new URL('./profile.sql', import.meta.url),
  'utf8',
);

export async function workspaceProfile(pool, subject, email) {
  // Macro blocks both the supplied address and its unaliased mailbox.
  const unaliased = email.replace(/\+[^@]*@/, '@');
  const { rows } = await pool.query(profileQuery, [
    `macro|${email}`,
    subject,
    email,
    unaliased,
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
