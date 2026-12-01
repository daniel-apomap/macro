import { useIsTeamAdmin } from '@queries/team/teams';

/**
 * Whether Settings → AI models is offered: only a self-hosted build reads
 * its model policy from the workspace, and only the current team's owners
 * and admins can change it. workspace-auth checks the same roles.
 */
export function useWorkspaceAiModelsAvailable(): () => boolean {
  if (import.meta.env.MODE !== 'selfhost') return () => false;
  const isTeamAdmin = useIsTeamAdmin();
  return () => isTeamAdmin();
}
