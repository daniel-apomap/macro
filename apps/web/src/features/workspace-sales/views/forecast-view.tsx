import { formatLocale, t } from '@app/lib/i18n';
import { toast } from '@core/component/Toast/Toast';
import { fireAndForget } from '@core/util/fireAndForget';
import { queryReadyGate } from '@queries/gate';
import { Button, Tabs } from '@ui';
import { createSignal, For, Match, Show, Switch } from 'solid-js';
import { createStore } from 'solid-js/store';
import {
  ForecastChart,
  forecastParts,
  monthName,
} from '../components/forecast-chart';
import { ListSection } from '../components/list-section';
import { useSalesHost } from '../context/sales-host';
import {
  type Assumption,
  chanceAt,
  type Forecast,
  type ForecastDeal,
  type ForecastInput,
  forecast,
} from '../core/forecast';
import { sampleForecast } from '../core/forecast-sample';
import { formatEuros } from '../core/format';
import { daysBetween } from '../core/quote';
import { refusalText } from '../core/refusals';
import { useSalesPermissions } from '../queries/access';
import { useForecastQuery, useRefreshBilling } from '../queries/forecast';
import { SalesContent, SalesTopBar } from './sales-frame';

/** What the next twelve months should bring, and from where. */
export function ForecastView() {
  const host = useSalesHost();
  const permissions = useSalesPermissions();
  const query = useForecastQuery();
  const refresh = useRefreshBilling();
  const [showsSample, setShowsSample] = createSignal(false);
  const [view, setView] = createSignal<'chart' | 'table'>('chart');
  const loaded = () => (queryReadyGate(query) ? query.data : undefined);
  /** There is something to show, even without a payment service. */
  const hasData = (input: ForecastInput) =>
    input.billing !== null || input.open.length + input.won.length > 0;
  const shown = () => {
    const input = loaded();
    if (!input) return undefined;
    if (showsSample()) return sampleForecast(input.today);
    return hasData(input) ? input : undefined;
  };
  const readAgain = () =>
    refresh.mutate(undefined, {
      onSuccess: () => toast.success(t('forecast.refreshed')),
      onError: (error) => toast.failure(refusalText(error)),
    });

  return (
    <>
      <SalesTopBar
        title={t('forecast.title')}
        actions={
          <Show when={shown()}>
            <Tabs
              aria-label={t('sales.view')}
              size="sm"
              options={[
                { value: 'chart', label: t('forecast.chart') },
                { value: 'table', label: t('forecast.table') },
              ]}
              value={view()}
              onChange={setView}
            />
          </Show>
        }
      />
      <SalesContent class="@container/forecast">
        <div class="mx-auto grid max-w-4xl gap-8 px-6 py-6 mobile:px-4">
          <Switch
            fallback={
              <p class="text-sm text-ink/60" role="status">
                {t('sales.loading')}
              </p>
            }
          >
            <Match when={shown()} keyed>
              {(input) => (
                <>
                  <Show when={showsSample()}>
                    <p class="flex items-center gap-3 rounded-xl bg-ink/4 px-4 py-2 text-sm">
                      <span class="flex-1">{t('forecast.sampleNote')}</span>
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => setShowsSample(false)}
                      >
                        {t('forecast.hideSample')}
                      </Button>
                    </p>
                  </Show>
                  <Figures
                    input={input}
                    view={view()}
                    isSample={showsSample()}
                  />
                  <Show when={!showsSample()}>
                    <Sources
                      input={input}
                      isPending={refresh.isPending}
                      canConnect={permissions()?.manage ?? false}
                      onRefresh={readAgain}
                      onConnect={host.openSettings}
                      onSample={() => setShowsSample(true)}
                    />
                  </Show>
                </>
              )}
            </Match>
            <Match when={query.isError}>
              <div class="grid justify-items-start gap-3">
                <p>{t('forecast.loadFailed')}</p>
                <Button
                  variant="secondary"
                  onClick={() =>
                    fireAndForget(query.refetch(), 'sales-forecast')
                  }
                >
                  {t('common.retry')}
                </Button>
              </div>
            </Match>
            <Match when={loaded()}>
              <div class="grid justify-items-start gap-3 py-6">
                <h2 class="text-lg font-medium">{t('forecast.empty')}</h2>
                <p class="max-w-prose text-sm text-ink/60">
                  {t('forecast.emptyDetail')}
                </p>
                <div class="flex flex-wrap gap-2">
                  <Show when={permissions()?.manage}>
                    <Button variant="primary" onClick={host.openSettings}>
                      {t('forecast.connect')}
                    </Button>
                  </Show>
                  <Button
                    variant="secondary"
                    onClick={() => setShowsSample(true)}
                  >
                    {t('forecast.showSample')}
                  </Button>
                </div>
              </div>
            </Match>
          </Switch>
        </div>
      </SalesContent>
    </>
  );
}

function Figures(props: {
  input: ForecastInput;
  view: 'chart' | 'table';
  isSample: boolean;
}) {
  const [assumptions, setAssumptions] = createStore<
    Record<string, Assumption | undefined>
  >({});
  const result = () => forecast(props.input, { ...assumptions });
  const growth = () => {
    const { expected, lastYear } = result();
    return lastYear ? Math.round((expected / lastYear - 1) * 100) : undefined;
  };
  const hasAssumptions = () =>
    Object.values(assumptions).some((entry) => entry !== undefined);
  return (
    <>
      <section>
        <h2 class="text-sm text-ink/60">{t('forecast.expected')}</h2>
        <div class="flex flex-wrap items-end gap-x-10 gap-y-4">
          <p class="text-[44px] font-semibold leading-tight tracking-tight tabular-nums mobile:text-4xl">
            {formatEuros(result().expected)}
          </p>
          <dl class="flex flex-wrap gap-x-8 gap-y-3 pb-1.5 text-sm">
            <Show when={growth() !== undefined}>
              <Figure
                value={`${(growth() ?? 0) > 0 ? '+' : ''}${growth()} %`}
                label={t('forecast.comparedToLastYear')}
              />
            </Show>
            <Figure
              value={formatEuros(result().safe)}
              label={t('forecast.safe')}
            />
            <Figure
              value={formatEuros(result().best)}
              label={t('forecast.best')}
            />
          </dl>
        </div>
      </section>
      <Show
        when={props.view === 'chart'}
        fallback={<MonthTable forecast={result()} />}
      >
        <ForecastChart months={result().months} />
      </Show>
      <Show when={props.input.open.length > 0}>
        <ListSection
          title={t('forecast.whatIf')}
          count={props.input.open.length}
          action={
            <Show when={hasAssumptions()}>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  for (const deal of props.input.open)
                    setAssumptions(deal.id, undefined);
                }}
              >
                {t('forecast.reset')}
              </Button>
            </Show>
          }
        >
          <p class="px-3 pb-2 text-sm text-ink/60">
            {t('forecast.whatIfDetail')}
          </p>
          <For each={props.input.open}>
            {(deal) => (
              <OpenDeal
                deal={deal}
                input={props.input}
                isSample={props.isSample}
                assumption={assumptions[deal.id] ?? 'likely'}
                onChange={(assumption) => setAssumptions(deal.id, assumption)}
              />
            )}
          </For>
        </ListSection>
      </Show>
    </>
  );
}

function Figure(props: { value: string; label: string }) {
  return (
    <div class="flex flex-col-reverse">
      <dt class="text-ink/60">{props.label}</dt>
      <dd class="font-medium tabular-nums">{props.value}</dd>
    </div>
  );
}

function OpenDeal(props: {
  deal: ForecastDeal;
  input: ForecastInput;
  isSample: boolean;
  assumption: Assumption;
  onChange: (assumption: Assumption) => void;
}) {
  const host = useSalesHost();
  const age = () => daysBetween(props.deal.since, props.input.today);
  const chance = () =>
    Math.round(100 * chanceAt(age(), props.input.history).chance);
  return (
    <div class="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-edge-divider px-3 py-2.5">
      <div class="min-w-44 flex-1">
        <Show when={!props.isSample} fallback={<p>{props.deal.company}</p>}>
          <button
            type="button"
            class="block max-w-full truncate text-left hover:underline"
            onClick={() => host.openQuote(props.deal.id)}
          >
            {props.deal.company}
          </button>
        </Show>
        <p class="text-sm text-ink/60">
          {t('forecast.chance', { count: age(), percent: chance() })}
        </p>
      </div>
      <span class="w-24 text-right tabular-nums">
        {formatEuros(props.deal.monthly * 12 + props.deal.once)}
      </span>
      <Tabs
        aria-label={props.deal.company}
        size="sm"
        options={[
          { value: 'lost', label: t('forecast.assumeLost') },
          { value: 'likely', label: t('forecast.assumeLikely') },
          { value: 'certain', label: t('forecast.assumeCertain') },
        ]}
        value={props.assumption}
        onChange={props.onChange}
      />
    </div>
  );
}

function MonthTable(props: { forecast: Forecast }) {
  return (
    <div class="overflow-x-auto">
      <table class="w-full border-collapse text-sm">
        <thead class="text-ink/60">
          <tr class="border-b border-edge-muted">
            <th class="py-2 pr-3 text-left font-normal">
              {t('forecast.month')}
            </th>
            <For each={forecastParts}>
              {(part) => (
                <th class="px-3 py-2 text-right font-normal">
                  {t(part.label)}
                </th>
              )}
            </For>
            <th class="py-2 pl-3 text-right font-normal">
              {t('forecast.total')}
            </th>
          </tr>
        </thead>
        <tbody class="tabular-nums">
          <For each={props.forecast.months}>
            {(month) => (
              <tr class="border-b border-edge-divider">
                <th class="py-2 pr-3 text-left font-normal">
                  {monthName(month.month, 'long')}
                </th>
                <For each={forecastParts}>
                  {(part) => (
                    <td class="px-3 py-2 text-right">
                      {formatEuros(month[part.key])}
                    </td>
                  )}
                </For>
                <td class="py-2 pl-3 text-right font-medium">
                  {formatEuros(month.running + month.won + month.open)}
                </td>
              </tr>
            )}
          </For>
        </tbody>
      </table>
    </div>
  );
}

const providerNames = { stripe: 'Stripe', mollie: 'Mollie' } as const;

/** Where the numbers come from, and how to get them again. */
function Sources(props: {
  input: ForecastInput;
  isPending: boolean;
  canConnect: boolean;
  onRefresh: () => void;
  onConnect: () => void;
  onSample: () => void;
}) {
  const fetched = () =>
    props.input.fetchedAt &&
    new Intl.DateTimeFormat(formatLocale(), {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(new Date(props.input.fetchedAt));
  return (
    <section class="grid justify-items-start gap-3 text-sm text-ink/60">
      <p>{t('forecast.howItWorks')}</p>
      <Show
        when={props.input.provider}
        fallback={
          <>
            <p>{t('forecast.notConnected')}</p>
            <div class="flex flex-wrap gap-2">
              <Show when={props.canConnect}>
                <Button variant="secondary" size="sm" onClick={props.onConnect}>
                  {t('forecast.connect')}
                </Button>
              </Show>
              <Button variant="ghost" size="sm" onClick={props.onSample}>
                {t('forecast.showSample')}
              </Button>
            </div>
          </>
        }
      >
        {(provider) => (
          <div class="flex flex-wrap items-center gap-3">
            <p>
              {t('forecast.readFrom', {
                name: providerNames[provider()],
                time: fetched() ?? '',
              })}
            </p>
            <Button
              variant="secondary"
              size="sm"
              loading={props.isPending}
              onClick={props.onRefresh}
            >
              {t('forecast.refresh')}
            </Button>
          </div>
        )}
      </Show>
    </section>
  );
}
