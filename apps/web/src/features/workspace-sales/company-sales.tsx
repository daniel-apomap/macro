import { lazyNamed } from '@core/util/lazyNamed';
import { type Accessor, Show, Suspense } from 'solid-js';
import { useSalesPermissions } from './queries/access';

const CompanySalesView = lazyNamed(
  () => import('./company-sales-host'),
  'HostedCompanySales'
);
const CompanySalesPage = lazyNamed(
  () => import('./company-sales-host'),
  'HostedCompanySalesPage'
);

/** Whether the person may see what a company was offered or has in use. */
export function useSeesCompanySales(): Accessor<boolean> {
  const permissions = useSalesPermissions();
  return () => !!(permissions()?.quotes || permissions()?.stock);
}

/**
 * A company's quotes, orders and devices, for the CRM's company page: a
 * section of its overview, or with `isPage` its Sales tab. Loads and shows
 * nothing for people without access to them.
 */
export function CompanySales(props: { companyId: string; isPage?: boolean }) {
  const isShown = useSeesCompanySales();
  return (
    <Show when={isShown()}>
      <Suspense fallback={null}>
        <Show
          when={props.isPage}
          fallback={<CompanySalesView companyId={props.companyId} />}
        >
          <CompanySalesPage companyId={props.companyId} />
        </Show>
      </Suspense>
    </Show>
  );
}
