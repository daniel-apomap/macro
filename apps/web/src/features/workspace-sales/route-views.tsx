import { t } from '@app/lib/i18n';
import {
  createSearchParams,
  useNavigate,
  useParams,
} from '@app/lib/split-router';
import { salesSplitRoute, stockSplitRoute } from '@app/routes/routes';
import { useSplitDisplayName } from '@components/app/split-layout/layoutUtils';
import {
  usePageViewTracking,
  withAuth,
} from '@components/app/split-layout/split-router/app-route-shell';
import { SplitPanel } from '@components/app/split-panel';
import { fireAndForget } from '@core/util/fireAndForget';
import type { ParentProps } from 'solid-js';
import { AppSalesHost } from './sales-host-adapter';
import {
  salesTabSearch,
  salesTabSearchCodec,
  stockTabSearch,
  stockTabSearchCodec,
} from './sales-search';
import { SalesViewSkeleton, StockViewSkeleton } from './sales-view-skeletons';
import { SalesWorkspace } from './views/sales-workspace';
import { StockWorkspace } from './views/stock-workspace';

function WorkspacePanel(props: ParentProps) {
  return (
    <SplitPanel.Root>
      <SplitPanel.Body>
        <AppSalesHost>{props.children}</AppSalesHost>
      </SplitPanel.Body>
    </SplitPanel.Root>
  );
}

/** `/sales`, with a quote below it when one is open. */
export const SalesRouteView = withAuth(() => {
  usePageViewTracking('sales');
  useSplitDisplayName(() => t('sales.title'));
  const navigate = useNavigate();
  const params = useParams<{ quoteId?: string }>();
  const [search] = createSearchParams(salesTabSearch);
  return (
    <WorkspacePanel>
      <SalesWorkspace
        tab={params.quoteId ? 'quotes' : search.tab}
        quoteId={params.quoteId}
        onTab={(tab) =>
          fireAndForget(
            navigate(
              { route: salesSplitRoute, params: {} },
              {
                search: {
                  [salesTabSearch.namespace]: salesTabSearchCodec.serialize({
                    tab,
                  }),
                },
              }
            ),
            'sales-navigation'
          )
        }
      />
    </WorkspacePanel>
  );
}, SalesViewSkeleton);

/** `/stock`, with an order below it when one is open. */
export const StockRouteView = withAuth(() => {
  usePageViewTracking('stock');
  useSplitDisplayName(() => t('stock.title'));
  const navigate = useNavigate();
  const params = useParams<{ orderId?: string }>();
  const [search] = createSearchParams(stockTabSearch);
  return (
    <WorkspacePanel>
      <StockWorkspace
        tab={params.orderId ? 'orders' : search.tab}
        orderId={params.orderId}
        onTab={(tab) =>
          fireAndForget(
            navigate(
              { route: stockSplitRoute, params: {} },
              {
                search: {
                  [stockTabSearch.namespace]: stockTabSearchCodec.serialize({
                    tab,
                  }),
                },
              }
            ),
            'sales-navigation'
          )
        }
      />
    </WorkspacePanel>
  );
}, StockViewSkeleton);
