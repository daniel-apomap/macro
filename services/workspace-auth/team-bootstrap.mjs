import { randomUUIDv7 } from 'node:crypto';
import { jsonObject, queryFields, RequestError } from './http.mjs';
import { requireWriter, transaction } from './macrodb.mjs';
import { profileKey } from './profile.mjs';
import { currentTeam } from './team.mjs';

export async function createFirstTeam({ req, url, profile, writer }) {
  queryFields(url, []);
  const body = await jsonObject(req, ['name', 'allow_domain_join']);
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  if (!name || name.length > 50 || /\p{Cc}/u.test(name)) {
    throw new RequestError(400, 'Invalid team name');
  }
  // Onboarding sends this hosted option by default. The private deployment
  // never honors it and reports no join domain to the client.
  if (
    body.allow_domain_join !== undefined &&
    typeof body.allow_domain_join !== 'boolean'
  ) {
    throw new RequestError(400, 'Invalid domain join option');
  }

  try {
    return await transaction(requireWriter(writer), async (db) => {
      const {
        rows: [{ id }],
      } = await db.query(
        'SELECT workspace_auth.create_first_team($2, $1, $3, $4, $5) AS id',
        [...profileKey(profile), randomUUIDv7(), name]
      );
      const current = await currentTeam(db, profile.id);
      if (current?.team.id !== id || current.role !== 'owner') {
        throw new RequestError(409, 'Workspace team ownership changed');
      }
      return [200, current.team];
    });
  } catch (error) {
    if (error.code === 'WA400')
      throw new RequestError(400, 'Invalid team name');
    if (error.code === 'WA403') {
      throw new RequestError(403, 'Team bootstrap is not authorized');
    }
    if (error.code === 'WA409' || error.code === '23505') {
      throw new RequestError(409, 'The workspace already has or had a team');
    }
    throw error;
  }
}
