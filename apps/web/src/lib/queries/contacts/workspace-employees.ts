import { useUserId } from '@core/context/user';
import {
  getDisplayName,
  getShownEmail,
  recipientEntityMapper,
  tryMacroId,
} from '@core/user';
import { type Accessor, createMemo } from 'solid-js';
import { queryReadyGate } from '../gate';
import { useCurrentTeamQuery } from '../team/teams';

/** Scoped options alongside personal contacts. Without the hosted contacts
 * rollout, a newly enrolled teammate has no personal-contact edge yet. */
export function useWorkspaceEmployeeOptions(
  enabled: Accessor<boolean> = () => true
) {
  if (import.meta.env.MODE !== 'selfhost') return () => [];
  const viewer = useUserId();
  const team = useCurrentTeamQuery(enabled);
  return createMemo(() => {
    if (!enabled() || !queryReadyGate(team) || !team.data) return [];
    const members = team.data.members;
    if (!members.some((member) => member.user_id === viewer())) return [];
    return members.flatMap((member) => {
      if (member.user_id === viewer()) return [];
      const id = tryMacroId(member.user_id);
      const email = getShownEmail(id);
      return id && email
        ? [
            recipientEntityMapper('user')({
              id,
              email,
              name: getDisplayName(id),
            }),
          ]
        : [];
    });
  });
}
