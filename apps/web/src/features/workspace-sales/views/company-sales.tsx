import { t } from '@app/lib/i18n';
import { fireAndForget } from '@core/util/fireAndForget';
import CaretDownIcon from '@icon/system/regular/caret-down.svg';
import CaretRightIcon from '@icon/system/regular/caret-right.svg';
import PlusIcon from '@icon/system/regular/plus.svg';
import { queryReadyGate } from '@queries/gate';
import { Button } from '@ui';
import { createSignal, For, type JSX, Show } from 'solid-js';
import { DeviceDialog } from '../components/device-dialog';
import type { CompanySales } from '../core/quote';
import type { Device } from '../core/stock';
import { useSalesPermissions } from '../queries/access';
import { useCompanySalesQuery } from '../queries/stock';
import { QuoteRow, useNewQuote } from './quote-list';
import { DeviceRow } from './stock-devices';
import { OrderRow } from './stock-orders';

/** Rows the overview shows before someone asks for all of them. */
const previewCount = 5;

function Group<T>(props: {
  title: string;
  entries: T[];
  /** Shows only the first rows, with a button for the rest. */
  isPreview?: boolean;
  children: (entry: T) => JSX.Element;
}) {
  const [showsAll, setShowsAll] = createSignal(false);
  const shown = () =>
    showsAll() || !props.isPreview
      ? props.entries
      : props.entries.slice(0, previewCount);
  return (
    <Show when={props.entries.length > 0}>
      <div class="grid gap-1">
        <h3 class="text-xs text-ink/60">{props.title}</h3>
        <div class="-mx-3">
          <For each={shown()}>{props.children}</For>
        </div>
        <Show when={props.entries.length > shown().length}>
          <Button
            variant="ghost"
            size="sm"
            class="justify-self-start"
            onClick={() => setShowsAll(true)}
          >
            {t('sales.showAll', { count: props.entries.length })}
          </Button>
        </Show>
      </div>
    </Show>
  );
}

function NewQuoteButton(props: { companyId: string }) {
  const permissions = useSalesPermissions();
  const newQuote = useNewQuote();
  return (
    <Show when={permissions()?.quotes}>
      <Button
        variant="secondary"
        size="sm"
        loading={newQuote.isPending()}
        onClick={() =>
          fireAndForget(
            newQuote.start({ id: props.companyId }),
            'sales-company'
          )
        }
      >
        <PlusIcon class="size-3.5" />
        {t('sales.newQuote')}
      </Button>
    </Show>
  );
}

/** A company's quotes, orders and devices, or that there are none. */
function CompanySalesLists(props: { companyId: string; isPreview?: boolean }) {
  const permissions = useSalesPermissions();
  const query = useCompanySalesQuery(() => props.companyId);
  const [device, setDevice] = createSignal<Device>();
  const known = () => (queryReadyGate(query) ? query.data : undefined);
  const isEmpty = (data: CompanySales) =>
    data.quotes.length + data.orders.length + data.devices.length === 0;
  return (
    <>
      <Show when={query.isError && !known()}>
        <p class="text-xs text-ink/60">{t('sales.companyFailed')}</p>
      </Show>
      <Show when={known()}>
        {(data) => (
          <Show
            when={!isEmpty(data())}
            fallback={
              <p class="text-xs text-ink/60">{t('sales.companyEmpty')}</p>
            }
          >
            <div class="@container/quotes grid gap-4">
              <Group
                title={t('sales.quotes')}
                entries={data().quotes}
                isPreview={props.isPreview}
              >
                {(quote) => (
                  <QuoteRow quote={quote} today={data().today} hidesCompany />
                )}
              </Group>
              <div class="@container/stock grid gap-4">
                <Group
                  title={t('stock.orders')}
                  entries={data().orders}
                  isPreview={props.isPreview}
                >
                  {(order) => <OrderRow order={order} hidesName />}
                </Group>
                <Group
                  title={t('stock.devices')}
                  entries={data().devices}
                  isPreview={props.isPreview}
                >
                  {(entry) => (
                    <DeviceRow
                      device={entry}
                      hidesCompany
                      onOpen={() => setDevice(entry)}
                    />
                  )}
                </Group>
              </div>
            </div>
          </Show>
        )}
      </Show>
      <Show when={device()} keyed>
        {(open) => (
          <DeviceDialog
            device={open}
            canMove={permissions()?.stock ?? false}
            onClose={() => setDevice(undefined)}
          />
        )}
      </Show>
    </>
  );
}

/** What a company was offered, has ordered and has in use, in its overview. */
export function CompanySalesView(props: { companyId: string }) {
  const [isOpen, setIsOpen] = createSignal(true);
  return (
    <section class="flex flex-col gap-2" aria-label={t('sales.title')}>
      <div class="flex items-center justify-between gap-3">
        <button
          type="button"
          class="flex min-w-0 items-center gap-1"
          aria-expanded={isOpen()}
          onClick={() => setIsOpen((open) => !open)}
        >
          <Show when={isOpen()} fallback={<CaretRightIcon class="size-3" />}>
            <CaretDownIcon class="size-3" />
          </Show>
          <span class="text-xs">{t('sales.title')}</span>
        </button>
        <NewQuoteButton companyId={props.companyId} />
      </div>
      <Show when={isOpen()}>
        <CompanySalesLists companyId={props.companyId} isPreview />
      </Show>
    </section>
  );
}

/** The same on the company's own Sales tab, every row at once. */
export function CompanySalesPage(props: { companyId: string }) {
  return (
    <section class="flex flex-col gap-4" aria-label={t('sales.title')}>
      <div class="flex items-center justify-between gap-3">
        <h2 class="text-sm font-medium">{t('sales.title')}</h2>
        <NewQuoteButton companyId={props.companyId} />
      </div>
      <CompanySalesLists companyId={props.companyId} />
    </section>
  );
}
