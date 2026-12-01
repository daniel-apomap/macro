// workspace-auth accepts exactly these ids and the agent service labels its
// models from the same file, so the page, the server and the model picker
// share one list.
import catalog from '../../../../../services/workspace-auth/ai-models.json';

/** A model a self-hosted workspace can offer its members. */
export type WorkspaceAiModel = (typeof catalog)[number];

/** Every model an admin can allow, in the order the page lists them. */
export const WORKSPACE_AI_MODELS: readonly WorkspaceAiModel[] = catalog;

export const WORKSPACE_AI_MODEL_IDS: readonly string[] = catalog.map(
  (model) => model.id
);
