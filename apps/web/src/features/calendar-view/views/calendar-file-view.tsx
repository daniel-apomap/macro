import { ViewShell, ViewSidebar } from '@app/components/view-shell';
import { t } from '@app/lib/i18n';
import { useSplitDisplayName } from '@components/app/split-layout/layoutUtils';
import { SplitPanel } from '@components/app/split-panel';
import { useUserId } from '@core/context/user';
import { Show } from 'solid-js';
import { CalendarFileAgenda } from './calendar-file-agenda';

export function CalendarFileView() {
  const userId = useUserId();
  useSplitDisplayName(() => t('nav.calendar'));

  return (
    <SplitPanel.Root>
      <SplitPanel.Body>
        <ViewShell.Root aside={false}>
          <ViewShell.Main>
            <ViewShell.TopBar>
              <ViewSidebar.Title caret={false}>
                {t('nav.calendar')}
              </ViewSidebar.Title>
            </ViewShell.TopBar>
            <ViewShell.Content class="overflow-y-auto touch:pt-[var(--mobile-content-inset-top,var(--safe-top,0px))] touch:pb-[var(--mobile-content-inset-bottom,0px)]">
              <Show when={userId()} keyed>
                {(_account) => <CalendarFileAgenda />}
              </Show>
            </ViewShell.Content>
          </ViewShell.Main>
        </ViewShell.Root>
      </SplitPanel.Body>
    </SplitPanel.Root>
  );
}
