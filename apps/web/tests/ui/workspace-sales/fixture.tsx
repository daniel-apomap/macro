import '@fontsource-variable/inter';
import '../../../src/index.css';
import { AnalyticsContextProvider } from '@app/lib/analytics/analytics-context';
import { ToastRegion } from '@core/component/Toast/ToastRegion';
import { ChannelDirectoryProvider } from '@core/context/channels';
import { EmailLinksContextProvider } from '@core/context/emailLinks';
import { UserContextProvider } from '@core/context/user';
import { enableUserInfoQuery } from '@core/context/user-info-gate';
import { isTouchDevice } from '@core/mobile/isTouchDevice';
import type { DirectoryChannel } from '@queries/channel/directory-core';
import { fillingDirectory } from '@queries/channel/tests/filling-directory';
import { queryClient } from '@queries/client';
import { QueryClientProvider } from '@tanstack/solid-query';
import { createSignal, Match, Switch } from 'solid-js';
import { render } from 'solid-js/web';
import { ViewShell, ViewSidebar } from '../../../src/components/view-shell';
import { macroDarkTheme } from '../../../src/features/theme/themes/macro-dark';
import { macroLightTheme } from '../../../src/features/theme/themes/macro-light';
import { applyTheme } from '../../../src/features/theme/utils/themeUtils';
import {
  type SalesHost,
  SalesHostProvider,
} from '../../../src/features/workspace-sales/context/sales-host';
import type {
  SalesTab,
  StockTab,
} from '../../../src/features/workspace-sales/core/areas';
import { SalesSidebar } from '../../../src/features/workspace-sales/crm-sales';
import {
  CompanySalesPage,
  CompanySalesView,
} from '../../../src/features/workspace-sales/views/company-sales';
import { DealQuoteButton } from '../../../src/features/workspace-sales/views/deal-quote';
import { SalesAccess } from '../../../src/features/workspace-sales/views/sales-access';
import { SalesCatalog } from '../../../src/features/workspace-sales/views/sales-catalog';
import { SalesSetup } from '../../../src/features/workspace-sales/views/sales-setup';
import { SalesPages } from '../../../src/features/workspace-sales/views/sales-workspace';
import { StockWorkspace } from '../../../src/features/workspace-sales/views/stock-workspace';
import { useInterfaceLanguageSync } from '../../../src/lib/i18n/use-interface-language-sync';

const params = new URLSearchParams(location.search);

/** The channels the person is in, without the app's cache. */
const channels = fillingDirectory();
channels.fill([
  {
    id: '00000000-0000-4000-8000-0000000000c1',
    name: 'Sales news',
    channelType: 'team',
  } as DirectoryChannel,
]);

/** Stands in for the router and CRM. */
function createHost(open: (page: string, id?: string) => void): SalesHost {
  const report = (text: string) => () => {
    document.body.dataset.host = text;
  };
  return {
    openQuotes: () => open('sales'),
    openQuote: (id) => open('sales', id),
    openCompany: report('company'),
    openStock: () => open('stock'),
    openOrder: (id) => open('stock', id),
    openSettings: report('settings'),
    createCompany: report('new company'),
    searchCompanies: (search) => ({
      companies: () =>
        ['Example Shop', 'Sample Store']
          .filter((name) =>
            name.toLowerCase().includes(search().trim().toLowerCase())
          )
          .map((name, index) => ({
            id: `00000000-0000-4000-8000-00000000000${index + 1}`,
            name,
            domain: `${name.split(' ')[0]?.toLowerCase()}.example`,
          })),
      isLoading: () => false,
    }),
    readRecipient: async () => ({
      company: 'Example Shop',
      contact: 'Kim Example',
      email: 'kim@shop.example',
    }),
  };
}

function Fixture() {
  useInterfaceLanguageSync();
  const [page, setPage] = createSignal(params.get('page') ?? 'catalog');
  const [id, setId] = createSignal(params.get('id') ?? undefined);
  const [tab, setTab] = createSignal(
    (params.get('tab') ?? 'quotes') as SalesTab
  );
  const [stockTab, setStockTab] = createSignal(
    (params.get('tab') ?? 'orders') as StockTab
  );
  const host = createHost((next, nextId) => {
    setPage(next);
    setId(nextId);
  });
  return (
    <main class="flex h-dvh flex-col bg-panel text-ink">
      <ChannelDirectoryProvider directory={channels.directory}>
        <SalesHostProvider host={host}>
          <Switch fallback={<SalesCatalog />}>
            <Match when={page() === 'access'}>
              <SalesAccess />
            </Match>
            <Match when={page() === 'company'}>
              <div class="mx-auto w-full max-w-3xl p-6">
                <CompanySalesView companyId={id() ?? ''} />
              </div>
            </Match>
            <Match when={page() === 'company-tab'}>
              <div class="mx-auto w-full max-w-3xl p-6">
                <CompanySalesPage companyId={id() ?? ''} />
              </div>
            </Match>
            <Match when={page() === 'setup'}>
              <SalesSetup />
            </Match>
            <Match when={page() === 'sales'}>
              {/* Customers, which these pages are part of, as far as they need it. */}
              <ViewShell.Root
                asidePreferenceKey="crm"
                main={{ preferredWidth: 720 }}
              >
                <ViewShell.Aside>
                  <ViewSidebar.Root reorderId="crm" aria-label="Customers">
                    <ViewSidebar.Content>
                      <SalesSidebar
                        active={tab()}
                        onSelect={(next) => {
                          setId(undefined);
                          setTab(next);
                        }}
                      />
                    </ViewSidebar.Content>
                  </ViewSidebar.Root>
                </ViewShell.Aside>
                <ViewShell.Main class="flex min-h-0 flex-col">
                  <SalesPages place={{ tab: tab(), quoteId: id() }} />
                </ViewShell.Main>
              </ViewShell.Root>
            </Match>
            <Match when={page() === 'deal'}>
              <DealQuoteButton
                pipelineId={params.get('pipeline') ?? ''}
                entryId={params.get('entry') ?? ''}
                companyId={params.get('company') ?? undefined}
              />
            </Match>
            <Match when={page() === 'stock'}>
              <StockWorkspace
                tab={stockTab()}
                orderId={id()}
                onTab={(next) => {
                  setId(undefined);
                  setStockTab(next);
                }}
              />
            </Match>
          </Switch>
        </SalesHostProvider>
      </ChannelDirectoryProvider>
      <ToastRegion />
    </main>
  );
}

document.documentElement.dataset.touchDevice = String(isTouchDevice());
applyTheme(params.has('dark') ? macroDarkTheme.id : macroLightTheme.id);
enableUserInfoQuery();

const root = document.getElementById('root');
if (root) {
  render(
    () => (
      <QueryClientProvider client={queryClient}>
        <UserContextProvider>
          <AnalyticsContextProvider>
            <EmailLinksContextProvider>
              <Fixture />
            </EmailLinksContextProvider>
          </AnalyticsContextProvider>
        </UserContextProvider>
      </QueryClientProvider>
    ),
    root
  );
}
