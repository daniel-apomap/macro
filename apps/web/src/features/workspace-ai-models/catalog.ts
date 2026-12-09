// workspace-auth accepts exactly these ids and the agent service labels its
// models from the same file, so the page, the server and the model picker
// share one list.
import { type TranslationKey, t } from '@app/lib/i18n';
import catalog from '../../../../../services/workspace-auth/ai-models.json';

/** A model a self-hosted workspace can offer its members. */
export type WorkspaceAiModel = (typeof catalog)[number];

/** Every model an admin can allow, in the order the page lists them. */
export const WORKSPACE_AI_MODELS: readonly WorkspaceAiModel[] = catalog;

export const WORKSPACE_AI_MODEL_IDS: readonly string[] = catalog.map(
  (model) => model.id
);

const effortNames: Partial<Record<string, TranslationKey>> = {
  none: 'workspaceAdmin.modelEffortNone',
  minimal: 'workspaceAdmin.modelEffortMinimal',
  low: 'workspaceAdmin.modelEffortLow',
  medium: 'workspaceAdmin.modelEffortMedium',
  high: 'workspaceAdmin.modelEffortHigh',
  xhigh: 'workspaceAdmin.modelEffortXHigh',
  max: 'workspaceAdmin.modelEffortMax',
};

/** A catalog reasoning effort's name in the interface language. */
export function effortLabel(effort: string): string {
  const key = effortNames[effort];
  return key ? t(key) : effort;
}
