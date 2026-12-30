import type { SalesPlace } from './core/areas';
import { AppSalesHost } from './sales-host-adapter';
import { CompanySalesPage, CompanySalesView } from './views/company-sales';
import { DealQuoteButton } from './views/deal-quote';
import { SalesPages } from './views/sales-workspace';

export function HostedCompanySales(props: { companyId: string }) {
  return (
    <AppSalesHost>
      <CompanySalesView companyId={props.companyId} />
    </AppSalesHost>
  );
}

export function HostedCompanySalesPage(props: { companyId: string }) {
  return (
    <AppSalesHost>
      <CompanySalesPage companyId={props.companyId} />
    </AppSalesHost>
  );
}

export function HostedSalesPages(props: { place: SalesPlace }) {
  return (
    <AppSalesHost>
      <SalesPages place={props.place} />
    </AppSalesHost>
  );
}

export function HostedDealQuote(props: {
  pipelineId: string;
  entryId: string;
  companyId: string | undefined;
}) {
  return (
    <AppSalesHost>
      <DealQuoteButton {...props} />
    </AppSalesHost>
  );
}
