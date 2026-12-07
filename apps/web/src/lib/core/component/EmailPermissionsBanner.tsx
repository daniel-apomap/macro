import { t } from '@app/lib/i18n';
import { useAddInboxFlow } from '@core/email-link';
import { workspaceManagedConnections } from '@core/email-link/workspace-managed';
import { fireAndForget } from '@core/util/fireAndForget';
import Caution from '@icon/system/regular/warning.svg';
import { Button } from '@ui';
import { Show } from 'solid-js';

export function EmailPermissionsBanner() {
  const startAddInbox = useAddInboxFlow();

  return (
    <div class="w-full bg-alert-bg border-y border-alert/20 text-alert-ink p-2">
      <div class="flex items-center gap-4">
        <Caution class="size-8 shrink-0" />
        <div class="flex flex-wrap flex-1 min-w-0 gap-2">
          <div class="text-sm shrink-0">
            {t('emailViews.noInboxesConnected')}
          </div>
          <span class="grow" />
          {/* Self-hosted mailboxes are connected by an admin in Employees. */}
          <Show
            when={!workspaceManagedConnections}
            fallback={
              <div class="text-sm">
                {t('workspaceAdmin.managedByAdministrator')}
              </div>
            }
          >
            <Button
              variant="primary"
              size="sm"
              class="px-4"
              onClick={() => fireAndForget(startAddInbox(), 'add-inbox')}
            >
              Connect Gmail
            </Button>
          </Show>
        </div>
      </div>
    </div>
  );
}
