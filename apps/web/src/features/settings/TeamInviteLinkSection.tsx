import { t } from '@app/lib/i18n';
import { toast } from '@core/component/Toast/Toast';
import { writeClipboardData } from '@core/util/dataTransfer';
import { fireAndForget } from '@core/util/fireAndForget';
import { getWebOrigin } from '@core/util/webOrigin';
import ArrowsClockwiseIcon from '@icon/system/regular/arrows-clockwise.svg';
import GearIcon from '@icon/system/regular/gear.svg';
import LinkIcon from '@icon/system/regular/link.svg';
import PowerIcon from '@icon/system/regular/power.svg';
import {
  useCreateTeamInviteLinkMutation,
  useDeleteTeamInviteLinkMutation,
  useTeamInviteLinkQuery,
} from '@queries/team/invite-link';
import { Button, ConfirmDialog, CopyButton, Dropdown } from '@ui';
import { createSignal, Show } from 'solid-js';
import { SettingsActionSkeleton } from './components/settings-skeletons';

/** The page a team invite link opens; see `TeamInviteLinkAcceptance`. */
export function teamInviteLinkUrl(token: string) {
  return `${getWebOrigin()}/app/team-invite?link=${encodeURIComponent(token)}`;
}

/**
 * Copies the join page. The copy buttons confirm in place; a reset, whose
 * confirm dialog closes, announces the new link's copy with a toast.
 */
async function copyTeamInviteLink(
  token: string,
  options: { announce?: boolean } = {}
) {
  if (await writeClipboardData({ 'text/plain': teamInviteLinkUrl(token) })) {
    if (options.announce) toast.success(t('teamMembers.inviteLinkCopied'));
    return true;
  }
  toast.failure(t('teamMembers.inviteLinkCopyFailed'));
  return false;
}

/** Creates the team's link and resolves to its token, or undefined on failure. */
async function createInviteLink(
  createLink: ReturnType<typeof useCreateTeamInviteLinkMutation>,
  teamId: string
) {
  try {
    return await createLink.mutateAsync({ teamId });
  } catch {
    // The mutation reports its own failure.
    return undefined;
  }
}

/**
 * Copies the team's invite link, creating the first one when the team has
 * none. While the link is unknown (it never loaded) the button stays disabled:
 * creating one would replace a link people already share.
 */
export function CopyTeamInviteLinkButton(props: {
  teamId: string;
  class?: string;
}) {
  const linkQuery = useTeamInviteLinkQuery(
    () => props.teamId,
    () => true
  );
  const createLink = useCreateTeamInviteLinkMutation();
  const token = () =>
    linkQuery.isPending ? undefined : (linkQuery.data?.token ?? null);
  const unknown = () => !linkQuery.isPending && linkQuery.data === undefined;
  const handleCopy = async () => {
    const current = token();
    if (current) return copyTeamInviteLink(current);
    if (current !== null || unknown()) return false;
    const created = await createInviteLink(createLink, props.teamId);
    return created ? copyTeamInviteLink(created) : false;
  };
  return (
    <CopyButton
      variant="secondary"
      class={props.class}
      disabled={linkQuery.isPending || createLink.isPending || unknown()}
      onClick={handleCopy}
      icon={<LinkIcon class="size-4" />}
    >
      {t('teamMembers.copyInviteLink')}
    </CopyButton>
  );
}

/**
 * The team's shareable invite link: anyone who opens it can join the team.
 * Anyone who may invite can copy it or create the first one; admins can
 * reset it or turn it off from the settings menu beside it, which breaks
 * links already shared.
 */
export function TeamInviteLinkSection(props: {
  teamId: string;
  canManage: boolean;
}) {
  const linkQuery = useTeamInviteLinkQuery(
    () => props.teamId,
    () => true
  );
  const createLink = useCreateTeamInviteLinkMutation();
  const deleteLink = useDeleteTeamInviteLinkMutation();
  const [confirming, setConfirming] = createSignal<'reset' | 'off'>();

  // Keep the cached link through a failed refetch. When it never loaded, the
  // link is unknown rather than missing: "Create link" would replace a link
  // people already share, so offer a retry instead.
  const link = () => (linkQuery.isPending ? undefined : linkQuery.data);
  const token = () => link()?.token ?? null;
  const unknown = () => !linkQuery.isPending && link() === undefined;
  const busy = () =>
    linkQuery.isPending || createLink.isPending || deleteLink.isPending;

  const handleCopyOrCreate = async () => {
    const current =
      token() ?? (await createInviteLink(createLink, props.teamId));
    return current ? copyTeamInviteLink(current) : false;
  };

  const resetLink = async () => {
    const created = await createInviteLink(createLink, props.teamId);
    if (created) await copyTeamInviteLink(created, { announce: true });
  };

  const handleConfirm = () => {
    if (confirming() === 'reset') {
      fireAndForget(resetLink(), 'team-invite-link');
    } else {
      deleteLink.mutate({ teamId: props.teamId });
    }
    setConfirming(undefined);
  };

  return (
    <>
      <div class="flex items-center justify-between gap-4">
        <div class="flex min-w-0 flex-col gap-1">
          <div class="text-sm font-medium text-ink">
            {t('teamMembers.inviteLink')}
          </div>
          <div class="text-sm text-ink-muted">
            <Show
              when={!unknown()}
              fallback={t('teamMembers.inviteLinkLoadFailed')}
            >
              {t('teamMembers.inviteLinkDescription')}
            </Show>
          </div>
        </div>
        <Show
          when={!unknown()}
          fallback={
            <Button
              variant="secondary"
              class="shrink-0"
              onClick={() =>
                fireAndForget(linkQuery.refetch(), 'team-invite-link')
              }
            >
              {t('common.retry')}
            </Button>
          }
        >
          <div class="flex shrink-0 items-center gap-1">
            <Show when={props.canManage && token()}>
              <Dropdown>
                <Dropdown.Trigger
                  aria-label={t('teamMembers.inviteLinkSettings')}
                  variant="ghost"
                  size="icon-md"
                  disabled={busy()}
                >
                  <GearIcon class="size-4" />
                </Dropdown.Trigger>
                <Dropdown.Content class="min-w-40">
                  <Dropdown.Group>
                    <Dropdown.Item onSelect={() => setConfirming('reset')}>
                      <ArrowsClockwiseIcon class="size-4" />
                      {t('teamMembers.resetLink')}
                    </Dropdown.Item>
                    <Dropdown.Item
                      class="text-failure data-highlighted:text-failure data-highlighted:bg-failure-bg"
                      onSelect={() => setConfirming('off')}
                    >
                      <PowerIcon class="size-4" />
                      {t('teamMembers.turnOffLink')}
                    </Dropdown.Item>
                  </Dropdown.Group>
                </Dropdown.Content>
              </Dropdown>
            </Show>
            <Show
              when={!linkQuery.isPending}
              fallback={<SettingsActionSkeleton label="Loading invite link" />}
            >
              <CopyButton
                variant="primary"
                disabled={busy()}
                onClick={handleCopyOrCreate}
                icon={<LinkIcon class="size-4" />}
              >
                <Show when={token()} fallback={t('teamMembers.createLink')}>
                  {t('teamMembers.copyLink')}
                </Show>
              </CopyButton>
            </Show>
          </div>
        </Show>
      </div>
      <ConfirmDialog
        open={!!confirming()}
        onOpenChange={(open) => !open && setConfirming(undefined)}
        title={
          confirming() === 'reset'
            ? t('teamMembers.resetInviteLink')
            : t('teamMembers.turnOffInviteLink')
        }
        tone="danger"
        confirmLabel={
          confirming() === 'reset'
            ? t('teamMembers.resetLink')
            : t('teamMembers.turnOffLink')
        }
        onConfirm={handleConfirm}
        body={
          confirming() === 'reset'
            ? t('teamMembers.resetInviteLinkDescription')
            : t('teamMembers.turnOffInviteLinkDescription')
        }
      />
    </>
  );
}
