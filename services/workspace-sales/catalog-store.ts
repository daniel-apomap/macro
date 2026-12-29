import { z } from 'zod';
import type { Database } from './database.ts';
import { RequestError } from './errors.ts';
import { type Catalog, catalogSchema, emptyCatalog } from './shared/catalog.ts';

export type StoredCatalog = {
  /** 0 until the first catalogue is saved. */
  revision: number;
  catalog: Catalog;
  savedBy: string | null;
  savedAt: string | null;
};

export const catalogChangeSchema = z.strictObject({
  /** The revision this edit started from. */
  baseRevision: z.int().min(0),
  catalog: catalogSchema,
});
export type CatalogChange = z.infer<typeof catalogChangeSchema>;

export async function readCatalog(
  db: Database,
  teamId: string
): Promise<StoredCatalog> {
  const { rows } = await db.query<{
    revision: number;
    catalog: unknown;
    savedBy: string;
    savedAt: Date;
  }>(
    `SELECT revision, catalog, created_by AS "savedBy", created_at AS "savedAt"
     FROM workspace_sales.catalog_revisions
     WHERE team_id = $1 ORDER BY revision DESC LIMIT 1`,
    [teamId]
  );
  const row = rows[0];
  if (!row)
    return { revision: 0, catalog: emptyCatalog, savedBy: null, savedAt: null };
  return {
    revision: row.revision,
    catalog: catalogSchema.parse(row.catalog),
    savedBy: row.savedBy,
    savedAt: row.savedAt.toISOString(),
  };
}

/** A catalogue as it was saved then. Revisions are never removed. */
export async function readCatalogRevision(
  db: Database,
  teamId: string,
  revision: number
): Promise<Catalog> {
  const { rows } = await db.query<{ catalog: unknown }>(
    `SELECT catalog FROM workspace_sales.catalog_revisions
     WHERE team_id = $1 AND revision = $2`,
    [teamId, revision]
  );
  return catalogSchema.parse(rows[0]?.catalog);
}

/** Adds a revision, unless someone saved one after the edit started. */
export async function saveCatalog(
  db: Database,
  teamId: string,
  savedBy: string,
  change: CatalogChange
): Promise<StoredCatalog> {
  // The primary key decides between two saves from the same base; the
  // condition catches a base that was already out of date.
  const { rowCount } = await db.query(
    `INSERT INTO workspace_sales.catalog_revisions (team_id, revision, catalog, created_by)
     SELECT $1, $2::integer + 1, $3::jsonb, $4
     WHERE $2::integer = COALESCE(
       (SELECT max(revision) FROM workspace_sales.catalog_revisions WHERE team_id = $1), 0)
     ON CONFLICT (team_id, revision) DO NOTHING`,
    [teamId, change.baseRevision, JSON.stringify(change.catalog), savedBy]
  );
  if (rowCount !== 1)
    throw new RequestError(
      409,
      'catalog_changed',
      'Someone else saved the catalogue'
    );
  return readCatalog(db, teamId);
}
