import { getDisplayName, getShownEmail } from '@core/user/displayName';
import { tryMacroId } from '@core/user/macroId';
import type { IUser } from '@core/user/types';
import { normalizeNameText } from '@core/util/name-match-score';
import { type Accessor, createMemo } from 'solid-js';
import { queryReadyGate } from '../gate';
import { useCurrentTeamQuery } from '../team/teams';

/** Scoped options alongside personal contacts. Without the hosted contacts
 * rollout, a newly enrolled teammate has no personal-contact edge yet. */
export function useWorkspaceEmployees(
  viewer: Accessor<string | undefined>,
  enabled: Accessor<boolean>,
  requested?: Accessor<ReadonlySet<string>>
) {
  if (import.meta.env.MODE !== 'selfhost') return () => [];
  const team = useCurrentTeamQuery(enabled);
  return createMemo(() => {
    if (!enabled() || !queryReadyGate(team) || !team.data) return [];
    const members = team.data.members;
    if (!members.some((member) => member.user_id === viewer())) return [];
    return members.flatMap((member) => {
      if (member.user_id === viewer()) return [];
      if (requested && !requested().has(member.user_id.toLowerCase()))
        return [];
      const id = tryMacroId(member.user_id);
      const email = getShownEmail(id);
      return id && email ? [{ id, email, name: getDisplayName(id) }] : [];
    });
  });
}

/** Match all typed words against the roster, including partial addresses. */
export function matchingEmployees(users: IUser[], query: string) {
  const words = normalizeNameText(query).split(' ').filter(Boolean);
  return words.length
    ? users.filter((user) => {
        const label = normalizeNameText(`${user.name} ${user.email}`);
        return words.every((word) => label.includes(word));
      })
    : users;
}
