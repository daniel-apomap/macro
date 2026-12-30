import { t } from '@app/lib/i18n';
import LockIcon from '@icon/system/regular/lock-key.svg';
import { Match, Show, Switch } from 'solid-js';
import type { SalesPlace } from '../core/areas';
import { useSalesPermissions } from '../queries/access';
import { salesAreas } from '../sales-areas';
import { ForecastView } from './forecast-view';
import { QuoteEditor } from './quote-editor';
import { QuoteList } from './quote-list';
import { SalesCatalog } from './sales-catalog';
import { SalesContent, SalesTopBar } from './sales-frame';

/** Quotes, the forecast and prices, as far as the person may use them. */
export function SalesPages(props: { place: SalesPlace }) {
  const permissions = useSalesPermissions();
  /** The chosen area, or the first one the person may use. */
  const tab = () => {
    const areas = salesAreas(permissions());
    return (
      areas.find((area) => area.value === props.place.tab)?.value ??
      areas[0]?.value
    );
  };
  return (
    <Show when={permissions()}>
      <Switch fallback={<NoSalesAccess />}>
        <Match when={tab() === 'quotes' && props.place.quoteId} keyed>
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
