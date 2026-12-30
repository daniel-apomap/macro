// Work for other services that must arrive although they may be down.
import type { Pool } from 'pg';
import type { Database } from './database.ts';

export type Task = {
  id: string;
  teamId: string;
  kind: string;
  quoteId: string | null;
  payload: unknown;
  attempts: number;
};

/** A queued message still inside the undo window is not a failed hand-over. */
export type TaskHandler = (
  task: Task
) => Promise<void | { checkAgainIn: number }>;

/** Seconds until the next try; one entry more than this gives up. */
const retryDelays = [30, 120, 600, 1800, 7200, 21_600, 43_200];
/** A worker that died leaves its task free again after this. */
const leaseSeconds = 120;

export async function addTask(
  db: Database,
  task: {
    teamId: string;
    kind: string;
    quoteId?: string;
    payload?: object;
    runAfter?: Date;
  }
): Promise<void> {
  await db.query(
    `INSERT INTO workspace_sales.tasks (team_id, kind, quote_id, payload, run_after)
     VALUES ($1, $2, $3, $4::jsonb, COALESCE($5, now()))`,
    [
      task.teamId,
      task.kind,
      task.quoteId ?? null,
      JSON.stringify(task.payload ?? {}),
      task.runAfter ?? null,
    ]
  );
}

const codeOf = (error: unknown): string =>
  error instanceof Error && 'code' in error && typeof error.code === 'string'
    ? error.code.slice(0, 60)
    : 'failed';

/**
 * Runs what is due, oldest first. A task is leased before it runs, so two
 * replicas never run it at once and a slow one never holds a transaction.
 */
export async function runDueTasks(
  pool: Pool,
  handlers: Record<string, TaskHandler>
): Promise<number> {
  let finished = 0;
  for (;;) {
    const { rows } = await pool.query<Task>(
      `UPDATE workspace_sales.tasks
       SET attempts = attempts + 1, run_after = now() + interval '${leaseSeconds} seconds'
       WHERE id = (
         SELECT id FROM workspace_sales.tasks
         WHERE status = 'waiting' AND run_after <= now()
         ORDER BY run_after, id LIMIT 1 FOR UPDATE SKIP LOCKED
       )
       RETURNING id, team_id AS "teamId", kind, quote_id AS "quoteId", payload, attempts`
    );
    const task = rows[0];
    if (!task) return finished;

    try {
      const handler = handlers[task.kind];
      if (!handler) throw new Error('No handler');
      const pending = await handler(task);
      if (pending) {
        await pool.query(
          `UPDATE workspace_sales.tasks
           SET attempts = 0, run_after = now() + $2 * interval '1 second', last_error = NULL
           WHERE id = $1 AND status = 'waiting'`,
          [task.id, pending.checkAgainIn]
        );
        continue;
      }
      await pool.query(
        `UPDATE workspace_sales.tasks
         SET status = 'done', finished_at = now(), last_error = NULL WHERE id = $1 AND status = 'waiting'`,
        [task.id]
      );
    } catch (error) {
      const delay = retryDelays[task.attempts - 1];
      await pool.query(
        delay === undefined
          ? `UPDATE workspace_sales.tasks
             SET status = 'failed', finished_at = now(), last_error = $2 WHERE id = $1 AND status = 'waiting'`
          : `UPDATE workspace_sales.tasks
             SET last_error = $2, run_after = now() + interval '${delay} seconds' WHERE id = $1 AND status = 'waiting'`,
        [task.id, codeOf(error)]
      );
    }
    finished += 1;
  }
}
