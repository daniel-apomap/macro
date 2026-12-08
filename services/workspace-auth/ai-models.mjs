import catalog from './ai-models.json' with { type: 'json' };
import { jsonObject, queryFields, RequestError } from './http.mjs';
import { transaction } from './macrodb.mjs';
import { lockAdminTeam } from './team.mjs';

// The web app's Settings → AI models page reads the same file, so a model the
// page offers is exactly a model this service accepts.
const modelIds = catalog.map(({ id }) => id);
// The reasoning efforts each model takes; the agent's ReasoningEffort lists
// the same ones.
const modelEfforts = new Map(catalog.map(({ id, efforts }) => [id, efforts]));

// The default efforts of `efforts` (model id → effort) that still fit
// `allowed`, in catalog order.
function fittingEfforts(efforts, allowed) {
  return Object.fromEntries(
    allowed
      .filter((id) => modelEfforts.get(id).includes(efforts[id]))
      .map((id) => [id, efforts[id]]),
  );
}

// The profile reader has no access to the workspace_ai schema, so reads use
// the settings writer too. Stored ids the catalog has since dropped are not
// reported; a dropped default reads as no default, and so does a default
// effort the model no longer takes or a model no longer allowed. The table
// holds at most one row, and none until an admin first chooses.
async function modelPolicy(db) {
  const {
    rows: [policy],
  } = await db.query(
    `SELECT allowed_models, default_model, default_efforts
     FROM workspace_ai.model_policy`,
  );
  if (!policy) return { allowed: [], default: null, defaultEfforts: {} };

  const allowed = modelIds.filter((id) => policy.allowed_models.includes(id));
  const defaultModel = allowed.includes(policy.default_model)
    ? policy.default_model
    : null;
  return {
    allowed,
    default: defaultModel,
    defaultEfforts: fittingEfforts(policy.default_efforts, allowed),
  };
}

export async function getAiModels({ url, writer }) {
  queryFields(url, []);
  return [200, await modelPolicy(writer)];
}

// Replaces the whole workspace policy: the models members may use, the one
// new chats start with, and the reasoning effort chats on a model run at
// until they choose one. A model left out of `defaultEfforts` runs at its
// provider's default.
export async function putAiModels({ req, url, writer, profile }) {
  queryFields(url, []);
  const {
    allowed,
    default: defaultModel,
    defaultEfforts,
  } = await jsonObject(req, ['allowed', 'default', 'defaultEfforts']);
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
  if (
    !defaultEfforts ||
    typeof defaultEfforts !== 'object' ||
    Array.isArray(defaultEfforts)
  ) {
    throw new RequestError(400, 'Expected default efforts');
  }
  if (Object.keys(defaultEfforts).some((id) => !allowed.includes(id))) {
    throw new RequestError(
      400,
      'A default effort must be for an allowed model',
    );
  }
  const efforts = fittingEfforts(defaultEfforts, allowed);
  if (Object.keys(efforts).length !== Object.keys(defaultEfforts).length) {
    throw new RequestError(400, 'Unsupported reasoning effort');
  }

  return transaction(writer, async (db) => {
    await lockAdminTeam(db, profile);
    // The writer may read only the conflict column and the policy columns,
    // so the update takes its values from the parameters, not from EXCLUDED.
    await db.query(
      `INSERT INTO workspace_ai.model_policy
         (allowed_models, default_model, default_efforts, updated_by)
       VALUES ($1::text[], $2, $3::jsonb, $4::uuid)
       ON CONFLICT (singleton) DO UPDATE SET allowed_models = $1::text[],
         default_model = $2, default_efforts = $3::jsonb,
         updated_by = $4::uuid, updated_at = now()`,
      [allowed, defaultModel, JSON.stringify(efforts), profile.subject],
    );
    return [200, await modelPolicy(db)];
  });
}
