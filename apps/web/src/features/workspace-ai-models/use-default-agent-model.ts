import { useHasPaidAccess } from '@core/auth/license';
import { defaultModelForPlan } from '@core/component/AI/constant';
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
