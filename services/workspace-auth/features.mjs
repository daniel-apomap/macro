import catalog from './feature-flags.json' with { type: 'json' };
import { jsonObject, onlyFields, queryFields, RequestError } from './http.mjs';
import { requireWriter, transaction } from './macrodb.mjs';
import { lockAdminTeam } from './team.mjs';

// The web app's Settings → Features page reads the same file, so a key the
// page offers is exactly a key this service accepts.
const keys = catalog.map(({ key }) => key);

// The profile reader has no access to the private workspace_auth schema, so
// reads use the settings writer too. Rows for keys the catalog has since
// dropped stay stored but are not reported.
async function featureValues(db) {
  const { rows } = await db.query(
    `SELECT key, enabled FROM workspace_auth.feature_flags
     WHERE key = ANY($1::text[])`,
    [keys],
  );
  const flags = {};
  for (const { key, enabled } of rows) flags[key] = enabled;
  return { flags };
}

export async function getFeatures({ url, writer }) {
  queryFields(url, []);
  return [200, await featureValues(requireWriter(writer))];
}

// `true` or `false` stores the workspace value; `null` returns the key to the
// web build's own value. One request applies all its changes or none.
export async function putFeatures({ req, url, writer, profile }) {
  queryFields(url, []);
  const { flags } = await jsonObject(req, ['flags']);
  const changes = Object.entries(onlyFields(flags, keys));
  if (!changes.length) throw new RequestError(400, 'Expected a feature value');

  const stored = [];
  const reset = [];
  for (const [key, enabled] of changes) {
    if (enabled === null) reset.push(key);
    else if (typeof enabled === 'boolean') stored.push([key, enabled]);
    else throw new RequestError(400, 'Expected true, false or null');
  }

  return transaction(requireWriter(writer), async (db) => {
    await lockAdminTeam(db, profile);
    if (stored.length) {
      // The writer may read only key and enabled, so the update takes the
      // actor from its parameter rather than from EXCLUDED.
      await db.query(
        `INSERT INTO workspace_auth.feature_flags (key, enabled, updated_by)
         SELECT change.key, change.enabled, $3::uuid
         FROM unnest($1::text[], $2::boolean[]) AS change(key, enabled)
         ON CONFLICT (key) DO UPDATE SET enabled = EXCLUDED.enabled,
           updated_by = $3::uuid, updated_at = now()`,
        [
          stored.map(([key]) => key),
          stored.map(([, value]) => value),
          profile.subject,
        ],
      );
    }
    if (reset.length) {
      await db.query(
        'DELETE FROM workspace_auth.feature_flags WHERE key = ANY($1::text[])',
        [reset],
      );
    }
    return [200, await featureValues(db)];
  });
}
