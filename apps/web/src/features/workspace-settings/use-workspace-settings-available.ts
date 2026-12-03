import { useIsTeamAdmin } from '@queries/team/teams';

/**
 * Whether Settings → Features and AI models are offered: only a self-hosted
 * build reads them from the workspace, and only the current team's owners
 * and admins can change them. workspace-auth checks the same roles.
 */
export function useWorkspaceSettingsAvailable(): () => boolean {
  if (import.meta.env.MODE !== 'selfhost') return () => false;
  const isTeamAdmin = useIsTeamAdmin();
  return () => isTeamAdmin();
}
