import { RequestError } from './http.mjs';
import { boundProfile, profileKey } from './profile.mjs';

export function requireWriter(writer) {
  if (!writer)
    throw new RequestError(503, 'Workspace settings writes are not configured');
  return writer;
}

export async function assertPrimary(db, profile) {
  const { rowCount } = await db.query(
    `SELECT 1 ${boundProfile}`,
    profileKey(profile),
  );
  if (rowCount !== 1) throw new RequestError(401, 'No workspace session');
}

// The capped team lists use existing scope indexes. When old statistics say
// most rows belong to one team, Postgres can instead scan the whole table for
// an empty list. Prefer incremental index scans only in the list transaction.
export async function preferIndexScans(db) {
  await db.query(
    'SET LOCAL enable_seqscan = off; SET LOCAL enable_bitmapscan = off',
  );
}

export async function transaction(pool, run, { readOnly = false } = {}) {
  const db = await pool.connect();
  let broken = false;
  try {
    // Read a roster or directory in the same snapshot as its authorization.
    await db.query(
      readOnly ? 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY' : 'BEGIN',
    );
    const result = await run(db);
    await db.query('COMMIT');
    return result;
  } catch (error) {
    try {
      await db.query('ROLLBACK');
    } catch {
      broken = true;
    }
    throw error;
  } finally {
    db.release(broken);
  }
}
