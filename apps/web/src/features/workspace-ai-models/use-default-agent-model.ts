import { t } from '@app/lib/i18n';
import { useHasPaidAccess } from '@core/auth/license';
import { defaultModelForPlan } from '@core/component/AI/constant';
import { effortLabel, WORKSPACE_AI_MODELS } from './catalog';
import { useWorkspaceAiModelsQuery } from './queries/workspace-ai-models';

/**
 * The model new routine steps start on. A self-hosted build's agent runs only
 * the models its owners and admins allow, so it starts on the default they
 * chose in Settings → AI models; until that is read, or before anyone chose,
 * the plan's default stands in and the agent runs it on the workspace
 * default. Other builds use the plan's default.
 */
export function useDefaultAgentModel(): () => string {
  const hasPaidAccess = useHasPaidAccess();
  const planDefault = () => defaultModelForPlan(hasPaidAccess());
  if (import.meta.env.MODE !== 'selfhost') return planDefault;

  const policy = useWorkspaceAiModelsQuery();
  return () => (policy.isSuccess ? policy.data.default : null) ?? planDefault();
}

/**
 * The reasoning effort Macro's own agent and chats run at on the workspace's
 * default model, named: the effort an owner or admin set for that model in
 * Settings → AI models, or the provider's default. Nothing outside a
 * self-hosted build, before the policy is read, or for a model without
 * efforts.
 */
export function useDefaultAgentEffort(): () => string | undefined {
  if (import.meta.env.MODE !== 'selfhost') return () => undefined;

  const policy = useWorkspaceAiModelsQuery();
  return () => {
    if (!policy.isSuccess) return undefined;

    const { default: defaultModel, defaultEfforts } = policy.data;
    const model = WORKSPACE_AI_MODELS.find(({ id }) => id === defaultModel);
    if (!model || model.efforts.length === 0) return undefined;

    const effort = defaultEfforts[model.id];
    return effort
      ? effortLabel(effort)
      : t('workspaceAdmin.modelEffortProvider');
  };
}
