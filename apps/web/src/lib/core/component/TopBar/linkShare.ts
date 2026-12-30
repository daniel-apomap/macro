import { type TranslationKey, t } from '@app/lib/i18n';
import type { ItemType } from '@service-storage/client';
import type { AccessLevel } from '@service-storage/generated/schemas/accessLevel';
import type { LinkShare } from '@service-storage/generated/schemas/linkShare';
import type { UpdateSharePermissionRequestV2 } from '@service-storage/generated/schemas/updateSharePermissionRequestV2';
import { match } from 'ts-pattern';

export const NO_LINK_SHARE = 'NONE' as const;

export type ShareItemType =
  | ItemType
  | 'initiative'
  | 'crm_pipeline'
  | 'external_chat';

const TEAM_SHARE_HINTS = new Map<ShareItemType, TranslationKey>([
  ['document', 'workspaceDrive.shareTeamDocument'],
  ['chat', 'workspaceDrive.shareTeamChat'],
  ['call', 'workspaceDrive.shareTeamCall'],
  ['project', 'workspaceDrive.shareTeamFolder'],
  ['agent_session', 'workspaceDrive.shareTeamSession'],
  ['initiative', 'workspaceDrive.shareTeamProject'],
  ['crm_pipeline', 'workspaceDrive.shareTeamPipeline'],
  ['database', 'workspaceDrive.shareTeamDatabase'],
  ['external_chat', 'workspaceDrive.shareTeamChat'],
]);

export function isTeamShareSupportedForItem(itemType: ShareItemType): boolean {
  return TEAM_SHARE_HINTS.has(itemType);
}

export function teamShareHint(itemType: ShareItemType, snippet: boolean) {
  const key = snippet
    ? 'workspaceDrive.shareTeamSnippet'
    : TEAM_SHARE_HINTS.get(itemType);
  return key ? t(key) : undefined;
}

/**
 * Human noun for copy such as "Share this chat with the owner's team." or a
 * mention card's "You don't have access to this event".
 */
export function getShareItemNoun(itemType: ShareItemType): string {
  return match(itemType)
    .with('email', () => 'email thread')
    .with('agent_session', () => 'agent session')
    .with('project', () => 'folder')
    .with('initiative', () => 'project')
    .with('crm_pipeline', () => 'pipeline')
    .with('crm_company', () => 'company')
    .with('crm_contact', () => 'contact')
    .with('calendar_event', () => 'event')
    .with('channel_message', () => 'message')
    .with('channel_thread', () => 'thread')
    .with('foreign', () => 'item')
    .with('harness', () => 'machine')
    .with('team', () => {
      throw new Error('teams do not support entity link sharing');
    })
    .with('external_chat', () => 'chat')
    .with('database_row', () => 'record')
    .with(
      'document',
      'chat',
      'channel',
      'call',
      'database',
      'form',
      'routine',
      (noun) => noun
    )
    .exhaustive();
}

export type LinkShareScope = LinkShare | typeof NO_LINK_SHARE;

export type LinkSharePayload = Required<
  Pick<UpdateSharePermissionRequestV2, 'linkShare' | 'linkShareAccessLevel'>
>;

export const NO_TEAM_SHARE = 'NONE' as const;

export type TeamShareLevel = Exclude<AccessLevel, 'owner'>;

export type TeamShareScope = TeamShareLevel | typeof NO_TEAM_SHARE;

export type CallTeamShareScope = typeof NO_TEAM_SHARE | 'view';

export type TeamSharePayload = Required<
  Pick<UpdateSharePermissionRequestV2, 'teamShareAccessLevel'>
>;

type LinkShareScopeCopy = {
  label: string;
  title: string;
  description: string;
};

export type ShareStatus = {
  kind: 'public' | 'team' | 'shared' | 'private';
  label: string;
  tooltip: string;
};

const LINK_SHARE_SCOPE_KEYS = {
  NONE: [
    'workspaceDrive.shareLinkExisting',
    'workspaceDrive.shareLinkExistingHint',
  ],
  PUBLIC: [
    'workspaceDrive.shareLinkPublic',
    'workspaceDrive.shareLinkPublicHint',
  ],
  TEAM: ['workspaceDrive.shareLinkTeam', 'workspaceDrive.shareLinkTeamHint'],
} satisfies Record<LinkShareScope, [TranslationKey, TranslationKey]>;

const TEAM_SHARE_KEYS = {
  NONE: 'workspaceDrive.shareNoTeamAccess',
  view: 'workspaceDrive.shareCanView',
  comment: 'workspaceDrive.shareCanComment',
  edit: 'workspaceDrive.shareCanEdit',
} satisfies Record<TeamShareScope, TranslationKey>;

const teamShareOption = <T extends TeamShareScope>(scope: T) => ({
  value: scope,
  get label() {
    return getTeamShareScopeCopy(scope);
  },
});

export const LINK_SHARE_SCOPE_OPTIONS = (
  ['NONE', 'PUBLIC', 'TEAM'] as const
).map((scope) => ({
  value: scope,
  get label() {
    return getLinkShareScopeCopy(scope).label;
  },
}));

export const TEAM_SHARE_SCOPE_OPTIONS = (
  ['NONE', 'view', 'comment', 'edit'] as const
).map(teamShareOption);

export const CALL_TEAM_SHARE_SCOPE_OPTIONS = (
  ['NONE', 'view'] as const satisfies readonly CallTeamShareScope[]
).map(teamShareOption);

export function teamShareScopeOptionsForItem(itemType: ShareItemType) {
  if (itemType === 'crm_pipeline')
    return TEAM_SHARE_SCOPE_OPTIONS.filter(
      (option) => option.value === 'NONE' || option.value === 'edit'
    );
  return itemType === 'call' || itemType === 'external_chat'
    ? CALL_TEAM_SHARE_SCOPE_OPTIONS
    : TEAM_SHARE_SCOPE_OPTIONS;
}

export function getLinkShareScope(
  linkShare: LinkShare | null | undefined
): LinkShareScope {
  return linkShare ?? NO_LINK_SHARE;
}

export function buildLinkSharePayload(
  scope: LinkShareScope,
  accessLevel?: AccessLevel | null
): LinkSharePayload {
  if (scope === NO_LINK_SHARE) {
    return {
      linkShare: null,
      linkShareAccessLevel: null,
    };
  }

  return {
    linkShare: scope,
    linkShareAccessLevel: accessLevel ?? 'view',
  };
}

export function buildLinkShareScopePayload(
  currentScope: LinkShareScope,
  nextScope: LinkShareScope,
  currentAccessLevel?: AccessLevel | null
): LinkSharePayload {
  const accessLevel =
    currentScope === NO_LINK_SHARE ? null : currentAccessLevel;
  return buildLinkSharePayload(nextScope, accessLevel);
}

/**
 * The levels the link may grant at `scope`. An item whose public link is
 * view-only (`publicViewOnly`) offers only view on a public link.
 */
export function linkShareLevelsForScope(
  scope: LinkShareScope,
  allowed: readonly AccessLevel[] | undefined,
  publicViewOnly: boolean
): readonly AccessLevel[] | undefined {
  return publicViewOnly && scope === 'PUBLIC' ? ['view'] : allowed;
}

/**
 * Holds a public link to view on an item whose public link is view-only, so
 * switching a team link that grants more to public doesn't carry its level.
 */
export function capPublicLinkLevel(
  payload: LinkSharePayload,
  publicViewOnly: boolean
): LinkSharePayload {
  if (!publicViewOnly || payload.linkShare !== 'PUBLIC') return payload;
  return { ...payload, linkShareAccessLevel: 'view' };
}

export function getLinkShareScopeCopy(
  scope: LinkShareScope
): LinkShareScopeCopy {
  const [titleKey, descriptionKey] = LINK_SHARE_SCOPE_KEYS[scope];
  const title = t(titleKey);
  return { label: title, title, description: t(descriptionKey) };
}

export function getTeamShareScope(
  teamShareAccessLevel: AccessLevel | null | undefined
): TeamShareScope {
  if (
    teamShareAccessLevel === 'view' ||
    teamShareAccessLevel === 'comment' ||
    teamShareAccessLevel === 'edit'
  ) {
    return teamShareAccessLevel;
  }
  return NO_TEAM_SHARE;
}

export function buildTeamSharePayload(scope: TeamShareScope): TeamSharePayload {
  return {
    teamShareAccessLevel: scope === NO_TEAM_SHARE ? null : scope,
  };
}

export function getTeamShareScopeCopy(scope: TeamShareScope): string {
  return t(TEAM_SHARE_KEYS[scope]);
}

export function getShareStatus(
  linkShare: LinkShare | null | undefined,
  hasExplicitShares: boolean,
  teamShareAccessLevel?: AccessLevel | null
): ShareStatus {
  if (linkShare === 'PUBLIC') {
    return {
      kind: 'public',
      label: t('workspaceDrive.sharePublic'),
      tooltip: getLinkShareScopeCopy('PUBLIC').description,
    };
  }

  if (linkShare === 'TEAM') {
    return {
      kind: 'team',
      label: t('workspaceDrive.shareTeam'),
      tooltip: getLinkShareScopeCopy('TEAM').description,
    };
  }

  if (getTeamShareScope(teamShareAccessLevel) !== 'NONE') {
    return {
      kind: 'team',
      label: t('workspaceDrive.shareTeam'),
      tooltip: t('workspaceDrive.shareTeamDirectHint'),
    };
  }

  if (hasExplicitShares) {
    return {
      kind: 'shared',
      label: t('viewMenus.shared'),
      tooltip: t('workspaceDrive.shareExplicitHint'),
    };
  }

  return {
    kind: 'private',
    label: t('workspaceDrive.shareJustMe'),
    tooltip: t('workspaceDrive.shareJustMeHint'),
  };
}
