import { lazyNamed } from '@core/util/lazyNamed';
import { Show, Suspense } from 'solid-js';
import { useSalesPermissions } from './queries/access';

const CompanySalesView = lazyNamed(
  () => import('./company-sales-host'),
  'HostedCompanySales'
);

/**
 * A company's quotes, orders and devices, for the CRM's company page. Loads
 * and shows nothing for people without access to them.
 */
export function CompanySales(props: { companyId: string }) {
  const permissions = useSalesPermissions();
  return (
    <Show when={permissions()?.quotes || permissions()?.stock}>
      <Suspense fallback={null}>
        <CompanySalesView companyId={props.companyId} />
      </Suspense>
    </Show>
  );
}
