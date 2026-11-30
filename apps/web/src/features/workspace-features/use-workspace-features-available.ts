import { useIsTeamAdmin } from '@queries/team/teams';

/**
 * Whether Settings → Features is offered: only a self-hosted build reads its
 * feature flags from the workspace, and only the current team's owners and
 * admins can change them. workspace-auth checks the same roles.
 */
export function useWorkspaceFeaturesAvailable(): () => boolean {
  if (import.meta.env.MODE !== 'selfhost') return () => false;
  const isTeamAdmin = useIsTeamAdmin();
  return () => isTeamAdmin();
}
