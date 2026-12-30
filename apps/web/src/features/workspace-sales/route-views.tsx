import { t } from '@app/lib/i18n';
import {
  createSearchParams,
  useNavigate,
  useParams,
} from '@app/lib/split-router';
import { stockSplitRoute } from '@app/routes/routes';
import { useSplitDisplayName } from '@components/app/split-layout/layoutUtils';
import {
  usePageViewTracking,
  withAuth,
} from '@components/app/split-layout/split-router/app-route-shell';
import { SplitPanel } from '@components/app/split-panel';
import { fireAndForget } from '@core/util/fireAndForget';
import type { ParentProps } from 'solid-js';
import { AppSalesHost } from './sales-host-adapter';
import { stockTabSearch, stockTabSearchCodec } from './sales-search';
import { StockViewSkeleton } from './sales-view-skeletons';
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
