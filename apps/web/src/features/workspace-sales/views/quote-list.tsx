import { t } from '@app/lib/i18n';
import { toast } from '@core/component/Toast/Toast';
import { UserIcon } from '@core/component/UserIcon';
import { fireAndForget } from '@core/util/fireAndForget';
import SearchIcon from '@icon/system/regular/magnifying-glass.svg';
import PlusIcon from '@icon/system/regular/plus.svg';
import { queryReadyGate } from '@queries/gate';
import { Button, InputGroup } from '@ui';
import { createSignal, For, Match, Show, Switch } from 'solid-js';
import { CompanyPicker } from '../components/company-picker';
import { ListRow, ListSection } from '../components/list-section';
import { StatusText } from '../components/status-text';
import { type CompanyChoice, useSalesHost } from '../context/sales-host';
import { formatCents } from '../core/format';
import { emptySelection, type QuoteSummary } from '../core/quote';
import {
  groupQuotes,
  matchesQuote,
  type QuoteGroup,
  quoteFigures,
} from '../core/quote-state';
import { namesText, quoteStatusText } from '../core/quote-text';
import { refusalText } from '../core/refusals';
import {
  type NewQuote,
  useCreateQuote,
  useQuotesQuery,
} from '../queries/quotes';
import { SalesContent, SalesTopBar } from './sales-frame';

const groupTitles = {
  followUp: 'sales.groupFollowUp',
  draft: 'sales.groupDraft',
  open: 'sales.groupOpen',
  accepted: 'sales.groupAccepted',
  closed: 'sales.groupClosed',
} as const satisfies Record<QuoteGroup['kind'], string>;

const columns =
  'grid-cols-[minmax(0,1fr)_auto] @[720px]/quotes:grid-cols-[4.5rem_minmax(0,1fr)_minmax(9rem,14rem)_6.5rem_1.5rem]';

export function QuoteRow(props: {
  quote: QuoteSummary;
  today: string;
  /** Left out where every row is about the same company. */
  hidesCompany?: boolean;
}) {
  const host = useSalesHost();
  const status = () => quoteStatusText(props.quote, props.today);
  return (
    <ListRow class={columns} onOpen={() => host.openQuote(props.quote.id)}>
      <span class="hidden text-sm tabular-nums text-ink/60 @[720px]/quotes:block">
        {props.quote.number}
      </span>
      <span class="min-w-0">
        <span class="block truncate">
          {props.hidesCompany
            ? namesText(props.quote.names)
            : props.quote.recipient.company}
        </span>
        <Show when={!props.hidesCompany}>
          <span class="block truncate text-sm text-ink/60">
            {namesText(props.quote.names)}
          </span>
        </Show>
      </span>
      <span class="order-last col-span-2 @[720px]/quotes:order-none @[720px]/quotes:col-span-1">
        <StatusText tone={status().tone}>{status().text}</StatusText>
      </span>
      <span class="text-right tabular-nums">
        {formatCents(props.quote.total.firstYear)}
      </span>
      <span class="hidden @[720px]/quotes:block">
        <UserIcon id={props.quote.ownerId} size="md" suppressClick />
      </span>
    </ListRow>
  );
}

/** Creates a draft for a company, with what the CRM knows about it. */
export function useNewQuote() {
  const host = useSalesHost();
  const create = useCreateQuote();
  const [isReading, setIsReading] = createSignal(false);
  return {
    isPending: () => isReading() || create.isPending,
    async start(
      company: Pick<CompanyChoice, 'id'>,
      options: { deal?: NewQuote['deal']; onDone?: () => void } = {}
    ) {
      setIsReading(true);
      try {
        const known = await host.readRecipient(company.id);
        const quote = await create.mutateAsync({
          companyId: company.id,
          deal: options.deal,
          draft: {
            recipient: {
              ...known,
              street: '',
              postalCode: '',
              city: '',
              country: 'DE',
            },
            selection: emptySelection,
            note: '',
            discountReason: '',
          },
        });
        options.onDone?.();
        host.openQuote(quote.id);
      } catch (error) {
        toast.failure(refusalText(error));
      } finally {
        setIsReading(false);
      }
    },
  };
}

export function QuoteList() {
  const query = useQuotesQuery();
  const newQuote = useNewQuote();
  const [search, setSearch] = createSignal('');
  const [isPicking, setIsPicking] = createSignal(false);
  const loaded = () => (queryReadyGate(query) ? query.data : undefined);
  const groups = () => {
    const data = loaded();
    if (!data) return [];
    const found = search().trim()
      ? data.quotes.filter((quote) => matchesQuote(quote, search().trim()))
      : data.quotes;
    return groupQuotes(found, data.today);
  };
  const figures = () => {
    const data = loaded();
    if (!data || data.quotes.length === 0) return '';
    const { open, openAmount, acceptedPercent } = quoteFigures(
      data.quotes,
      data.today
    );
    return [
      t('sales.openFigures', { count: open, amount: formatCents(openAmount) }),
      acceptedPercent !== undefined &&
        t('sales.acceptedFigures', { percent: acceptedPercent }),
    ]
      .filter(Boolean)
      .join(' ');
  };

  return (
    <>
      <SalesTopBar
        title={t('sales.quotes')}
        actions={
          <>
            <InputGroup class="w-56 mobile:w-36">
              <InputGroup.Addon>
                <SearchIcon class="size-4" />
              </InputGroup.Addon>
              <InputGroup.Input
                type="search"
                aria-label={t('sales.searchQuotes')}
                placeholder={t('sales.searchQuotes')}
                value={search()}
                onInput={(event) => setSearch(event.currentTarget.value)}
              />
            </InputGroup>
            <Button
              variant="primary"
              size="sm"
              onClick={() => setIsPicking(true)}
            >
              <PlusIcon class="size-4" />
              <span class="mobile:sr-only">{t('sales.newQuote')}</span>
            </Button>
          </>
        }
      />
      <SalesContent class="@container/quotes">
        <div class="mx-auto grid max-w-4xl gap-6 px-3 py-4">
          <Show when={!search().trim() && figures()}>
            {(text) => <p class="px-3 text-sm text-ink/60">{text()}</p>}
          </Show>
          <For each={groups()}>
            {(group) => (
              <ListSection
                title={t(groupTitles[group.kind])}
                count={group.quotes.length}
              >
                <For each={group.quotes}>
                  {(quote) => (
                    <QuoteRow quote={quote} today={loaded()?.today ?? ''} />
                  )}
                </For>
              </ListSection>
            )}
          </For>
          <Switch>
            <Match when={query.isPending}>
              <p class="px-3 text-sm text-ink/60" role="status">
                {t('sales.loading')}
              </p>
            </Match>
            <Match when={query.isError && !loaded()}>
              <div class="grid justify-items-start gap-3 px-3">
                <p>{t('sales.quotesLoadFailed')}</p>
                <Button
                  variant="secondary"
                  onClick={() => fireAndForget(query.refetch(), 'sales-quotes')}
                >
                  {t('common.retry')}
                </Button>
              </div>
            </Match>
            <Match when={groups().length === 0 && search().trim()}>
              <p class="px-3 text-sm text-ink/60" role="status">
                {t('sales.nothingFound', { search: search().trim() })}
              </p>
            </Match>
            <Match when={groups().length === 0}>
              <div class="grid justify-items-start gap-3 px-3 py-6">
                <h2 class="text-base font-medium">{t('sales.noQuotes')}</h2>
                <p class="text-sm text-ink/60">{t('sales.noQuotesDetail')}</p>
                <Button variant="primary" onClick={() => setIsPicking(true)}>
                  {t('sales.newQuote')}
                </Button>
              </div>
            </Match>
          </Switch>
        </div>
      </SalesContent>
      <Show when={isPicking()}>
        <CompanyPicker
          title={t('sales.quoteFor')}
          isPending={newQuote.isPending()}
          onChoose={(company) =>
            fireAndForget(
              newQuote.start(company, { onDone: () => setIsPicking(false) }),
              'sales-quotes'
            )
          }
          onClose={() => setIsPicking(false)}
        />
      </Show>
    </>
  );
}
