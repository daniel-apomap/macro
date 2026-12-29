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
import { CompanySalesView } from '../../../src/features/workspace-sales/views/company-sales';
import { SalesAccess } from '../../../src/features/workspace-sales/views/sales-access';
import { SalesCatalog } from '../../../src/features/workspace-sales/views/sales-catalog';
import { SalesSetup } from '../../../src/features/workspace-sales/views/sales-setup';
import { SalesWorkspace } from '../../../src/features/workspace-sales/views/sales-workspace';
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

/** Stands in for the router, the CRM and the mail composer. */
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
    composeMail: (mail) => report(`mail ${mail.subject}\n${mail.body}`)(),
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
            <Match when={page() === 'setup'}>
              <SalesSetup />
            </Match>
            <Match when={page() === 'sales'}>
              <SalesWorkspace
                tab={tab()}
                quoteId={id()}
                onTab={(next) => {
                  setId(undefined);
                  setTab(next);
                }}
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
