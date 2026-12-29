import '@fontsource-variable/inter';
import '../../../src/index.css';
import { AnalyticsContextProvider } from '@app/lib/analytics/analytics-context';
import { ToastRegion } from '@core/component/Toast/ToastRegion';
import { EmailLinksContextProvider } from '@core/context/emailLinks';
import { UserContextProvider } from '@core/context/user';
import { enableUserInfoQuery } from '@core/context/user-info-gate';
import { isTouchDevice } from '@core/mobile/isTouchDevice';
import { queryClient } from '@queries/client';
import { QueryClientProvider } from '@tanstack/solid-query';
import { render } from 'solid-js/web';
import { macroDarkTheme } from '../../../src/features/theme/themes/macro-dark';
import { macroLightTheme } from '../../../src/features/theme/themes/macro-light';
import { applyTheme } from '../../../src/features/theme/utils/themeUtils';
import { SalesAccess } from '../../../src/features/workspace-sales/views/sales-access';
import { SalesCatalog } from '../../../src/features/workspace-sales/views/sales-catalog';
import { useInterfaceLanguageSync } from '../../../src/lib/i18n/use-interface-language-sync';

const params = new URLSearchParams(location.search);

function Fixture() {
  useInterfaceLanguageSync();
  return (
    <main class="h-dvh bg-panel text-ink">
      {params.get('page') === 'access' ? <SalesAccess /> : <SalesCatalog />}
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
