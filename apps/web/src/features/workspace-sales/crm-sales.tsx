import { CollapsibleSection, ViewSidebar } from '@app/components/view-shell';
import { t } from '@app/lib/i18n';
import { lazyNamed } from '@core/util/lazyNamed';
import { createSignal, For, Show, Suspense } from 'solid-js';
import type { SalesPlace, SalesTab } from './core/areas';
import { useSalesPermissions } from './queries/access';
import { salesAreas } from './sales-areas';

const HostedSalesPages = lazyNamed(
  () => import('./company-sales-host'),
  'HostedSalesPages'
);
const HostedDealQuote = lazyNamed(
  () => import('./company-sales-host'),
  'HostedDealQuote'
);

/** The sales areas the person may use, for Customers' own navigation. */
export function useSalesAreas() {
  const permissions = useSalesPermissions();
  return () => salesAreas(permissions());
}

/** The sales section of the Customers sidebar. */
export function SalesSidebar(props: {
  active: SalesTab | undefined;
  onSelect: (tab: SalesTab) => void;
}) {
  const areas = useSalesAreas();
  const [isOpen, setIsOpen] = createSignal(true);
  return (
    <Show when={areas().length > 0}>
      <CollapsibleSection.Root
        sectionId="sales"
        sectionLabel={t('sales.title')}
        open={isOpen()}
        onOpenChange={setIsOpen}
      >
        <CollapsibleSection.Header>
          <CollapsibleSection.Trigger>
            <span>{t('sales.title')}</span>
            <CollapsibleSection.Indicator />
          </CollapsibleSection.Trigger>
        </CollapsibleSection.Header>
        <CollapsibleSection.Content>
          <ViewSidebar.Nav aria-label={t('sales.title')}>
            <For each={areas()}>
              {(area) => (
                <ViewSidebar.Item
                  active={props.active === area.value}
                  onClick={() => props.onSelect(area.value)}
                >
                  <ViewSidebar.Icon>
                    <area.icon class="size-4" />
                  </ViewSidebar.Icon>
                  <span class="min-w-0 flex-1 truncate">{area.label}</span>
                </ViewSidebar.Item>
              )}
            </For>
          </ViewSidebar.Nav>
        </CollapsibleSection.Content>
      </CollapsibleSection.Root>
    </Show>
  );
}

/** A sales page in Customers, with its own top bar. */
export function CrmSalesPages(props: { place: SalesPlace }) {
  return (
    <Suspense fallback={null}>
      <HostedSalesPages place={props.place} />
    </Suspense>
  );
}

/** Starts a quote from a pipeline entry, for people who may write quotes. */
export function DealQuote(props: {
  pipelineId: string;
  entryId: string;
  /** Unknown in a pipeline whose entries are not linked to companies. */
  companyId: string | undefined;
}) {
  const permissions = useSalesPermissions();
  return (
    <Show when={permissions()?.quotes}>
      <Suspense fallback={null}>
        <HostedDealQuote {...props} />
      </Suspense>
    </Show>
  );
}
