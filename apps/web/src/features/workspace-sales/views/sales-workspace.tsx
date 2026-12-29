import { t } from '@app/lib/i18n';
import ChartIcon from '@icon/system/regular/chart-bar.svg';
import FileIcon from '@icon/system/regular/file-text.svg';
import LockIcon from '@icon/system/regular/lock-key.svg';
import StackIcon from '@icon/system/regular/stack.svg';
import { Match, Show, Switch } from 'solid-js';
import type { SalesTab } from '../core/areas';
import { useSalesPermissions } from '../queries/access';
import { ForecastView } from './forecast-view';
import { QuoteEditor } from './quote-editor';
import { QuoteList } from './quote-list';
import { SalesCatalog } from './sales-catalog';
import {
  type FrameTab,
  SalesContent,
  SalesFrame,
  SalesTopBar,
} from './sales-frame';

/** Quotes, the forecast and prices, as far as the person may use them. */
export function SalesWorkspace(props: {
  tab: SalesTab;
  quoteId?: string;
  onTab: (tab: SalesTab) => void;
}) {
  const permissions = useSalesPermissions();
  const tabs = (): FrameTab<SalesTab>[] => {
    const may = permissions();
    const all: (FrameTab<SalesTab> & { isShown?: boolean })[] = [
      {
        value: 'quotes',
        label: t('sales.quotes'),
        icon: FileIcon,
        isShown: may?.quotes,
      },
      {
        value: 'forecast',
        label: t('forecast.title'),
        icon: ChartIcon,
        isShown: may?.forecast,
      },
      {
        value: 'catalog',
        label: t('settingsNav.tabSalesCatalog'),
        icon: StackIcon,
        isShown: may?.manage,
      },
    ];
    return all.filter((tab) => tab.isShown);
  };
  /** The chosen area, or the first one the person may use. */
  const tab = () =>
    tabs().find((entry) => entry.value === props.tab)?.value ??
    tabs()[0]?.value;
  return (
    <SalesFrame
      id="sales"
      title={t('sales.title')}
      tabs={tabs()}
      tab={tab()}
      onTab={props.onTab}
    >
      <Show when={permissions()}>
        <Switch fallback={<NoSalesAccess />}>
          <Match when={tab() === 'quotes' && props.quoteId} keyed>
            {(id) => <QuoteEditor quoteId={id} />}
          </Match>
          <Match when={tab() === 'quotes'}>
            <QuoteList />
          </Match>
          <Match when={tab() === 'forecast'}>
            <ForecastView />
          </Match>
          <Match when={tab() === 'catalog'}>
            {/* The page below has the title. */}
            <SalesTopBar title="" />
            <SalesContent>
              <SalesCatalog />
            </SalesContent>
          </Match>
        </Switch>
      </Show>
    </SalesFrame>
  );
}

export function NoSalesAccess() {
  return (
    <div class="grid h-full content-center justify-items-center gap-2 p-6 text-center">
      <LockIcon class="size-5 text-ink/50" />
      <h2 class="text-base font-medium">{t('sales.noAccess')}</h2>
      <p class="max-w-md text-sm text-ink/60">{t('sales.noAccessDetail')}</p>
    </div>
  );
}
