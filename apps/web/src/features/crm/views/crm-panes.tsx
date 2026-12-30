import { CollectionPanes, ViewShell } from '@app/components/view-shell';
import { type ComponentProps, Show, splitProps } from 'solid-js';
import type { SalesPlace } from '../../workspace-sales/core/areas';
import { CrmSalesPages } from '../../workspace-sales/crm-sales';
import { CrmMobileCreatePill } from '../components/crm-mobile-create-pill';

/** The workspace's list and detail, or a sales page in their place. */
export function CrmPanes(
  props: ComponentProps<typeof CollectionPanes> & {
    sales: SalesPlace | undefined;
  }
) {
  const [own, panes] = splitProps(props, ['sales']);
  return (
    <Show when={own.sales} fallback={<CollectionPanes {...panes} />}>
      {(place) => (
        <ViewShell.Main class="flex min-h-0 flex-col">
          <CrmSalesPages place={place()} />
          {/* These pages have their own New button, so none floats here. */}
          <CrmMobileCreatePill />
        </ViewShell.Main>
      )}
    </Show>
  );
}
