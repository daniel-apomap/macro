import { AppSalesHost } from './sales-host-adapter';
import { CompanySalesView } from './views/company-sales';

export function HostedCompanySales(props: { companyId: string }) {
  return (
    <AppSalesHost>
      <CompanySalesView companyId={props.companyId} />
    </AppSalesHost>
  );
}
