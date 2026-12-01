import catalog from './ai-models.json' with { type: 'json' };
import { jsonObject, queryFields, RequestError } from './http.mjs';
import { requireWriter, transaction } from './macrodb.mjs';
import { lockAdminTeam } from './team.mjs';

// The web app's Settings → AI models page reads the same file, so a model the
// page offers is exactly a model this service accepts.
const modelIds = catalog.map(({ id }) => id);

// The profile reader has no access to the workspace_ai schema, so reads use
// the settings writer too. Stored ids the catalog has since dropped are not
// reported; a dropped default reads as no default. The table holds at most
// one row, and none until an admin first chooses.
async function modelPolicy(db) {
  const {
    rows: [policy],
  } = await db.query(
    'SELECT allowed_models, default_model FROM workspace_ai.model_policy',
  );
  if (!policy) return { allowed: [], default: null };

  const allowed = modelIds.filter((id) => policy.allowed_models.includes(id));
  const defaultModel = allowed.includes(policy.default_model)
    ? policy.default_model
    : null;
  return { allowed, default: defaultModel };
}

export async function getAiModels({ url, writer }) {
  queryFields(url, []);
  return [200, await modelPolicy(requireWriter(writer))];
}

// Replaces the whole workspace policy: the models members may use and the
// one new chats start with.
export async function putAiModels({ req, url, writer, profile }) {
  queryFields(url, []);
  const { allowed, default: defaultModel } = await jsonObject(req, [
    'allowed',
    'default',
  ]);
  if (!Array.isArray(allowed) || !allowed.length) {
    throw new RequestError(400, 'Expected at least one allowed model');
  }
  if (allowed.some((id) => !modelIds.includes(id))) {
    throw new RequestError(400, 'Unknown AI model');
  }
  if (new Set(allowed).size !== allowed.length) {
    throw new RequestError(400, 'Duplicate AI model');
  }
  if (!allowed.includes(defaultModel)) {
    throw new RequestError(400, 'The default must be an allowed model');
  }

  return transaction(requireWriter(writer), async (db) => {
    await lockAdminTeam(db, profile);
    // The writer may read only the conflict column and the two model columns,
    // so the update takes its values from the parameters, not from EXCLUDED.
    await db.query(
      `INSERT INTO workspace_ai.model_policy (allowed_models, default_model, updated_by)
       VALUES ($1::text[], $2, $3::uuid)
       ON CONFLICT (singleton) DO UPDATE SET allowed_models = $1::text[],
         default_model = $2, updated_by = $3::uuid, updated_at = now()`,
      [allowed, defaultModel, profile.subject],
    );
    return [200, await modelPolicy(db)];
  });
}
