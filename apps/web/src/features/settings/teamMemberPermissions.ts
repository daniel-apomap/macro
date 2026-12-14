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
 * The self-hosted invitation resend and offboarding actions share the
 * employee management boundary, which is stricter than team removal.
 */
export function canManageOtherEmployee(
  actingUserId: string | undefined,
  actingRole: TeamRole | undefined,
  targetMember: TeamMember
): boolean {
  return (
    canRemoveTeamMember(actingUserId, actingRole, targetMember) &&
    (targetMember.role === TeamRole.member ||
      (actingRole === TeamRole.owner && targetMember.role === TeamRole.admin))
  );
}
