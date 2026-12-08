import type { TeamMember } from '@service-auth/generated/schemas/teamMember';
import { TeamRole } from '@service-auth/generated/schemas/teamRole';

export function isTeamAdminOrOwner(role: TeamRole | undefined): boolean {
  return role === TeamRole.admin || role === TeamRole.owner;
}

/** Admins and owners can always invite; members only when the team allows it. */
export function canInviteToTeam(
  role: TeamRole | undefined,
  allowNonAdminInvites: boolean
): boolean {
  return isTeamAdminOrOwner(role) || allowNonAdminInvites;
}

export function canRemoveTeamMember(
  actingUserId: string | undefined,
  actingRole: TeamRole | undefined,
  targetMember: TeamMember
): boolean {
  return (
    actingUserId !== undefined &&
    isTeamAdminOrOwner(actingRole) &&
    targetMember.user_id !== actingUserId &&
    targetMember.role !== TeamRole.owner
  );
}

/**
 * Self-hosted: who can email an employee their sign-in invitation again.
 * As workspace-auth checks, owners reach any teammate and admins only
 * ordinary members; nobody resends their own.
 */
export function canResendEmployeeInvitation(
  actingUserId: string | undefined,
  actingRole: TeamRole | undefined,
  targetMember: TeamMember
): boolean {
  if (actingUserId === undefined || targetMember.user_id === actingUserId)
    return false;
  if (actingRole === TeamRole.owner) return true;
  return actingRole === TeamRole.admin && targetMember.role === TeamRole.member;
}
