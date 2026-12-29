import { t } from '@app/lib/i18n';
import { fireAndForget } from '@core/util/fireAndForget';
import CaretDownIcon from '@icon/system/regular/caret-down.svg';
import CaretRightIcon from '@icon/system/regular/caret-right.svg';
import PlusIcon from '@icon/system/regular/plus.svg';
import { queryReadyGate } from '@queries/gate';
import { Button } from '@ui';
import { createSignal, For, type JSX, Show } from 'solid-js';
import { DeviceDialog } from '../components/device-dialog';
import type { Device } from '../core/stock';
import { useSalesPermissions } from '../queries/access';
import { useCompanySalesQuery } from '../queries/stock';
import { QuoteRow, useNewQuote } from './quote-list';
import { DeviceRow } from './stock-devices';
import { OrderRow } from './stock-orders';

/** Rows shown before someone asks for all of them. */
const previewCount = 5;

function Group<T>(props: {
  title: string;
  entries: T[];
  children: (entry: T) => JSX.Element;
}) {
  const [showsAll, setShowsAll] = createSignal(false);
  const shown = () =>
    showsAll() ? props.entries : props.entries.slice(0, previewCount);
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

/** What a company was offered, has ordered and has in use. */
export function CompanySalesView(props: { companyId: string }) {
  const permissions = useSalesPermissions();
  const query = useCompanySalesQuery(() => props.companyId);
  const newQuote = useNewQuote();
  const [isOpen, setIsOpen] = createSignal(true);
  const [device, setDevice] = createSignal<Device>();
  const known = () => (queryReadyGate(query) ? query.data : undefined);
  const isEmpty = () => {
    const data = known();
    return (
      data !== undefined &&
      data.quotes.length + data.orders.length + data.devices.length === 0
    );
  };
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
      </div>
      <Show when={isOpen()}>
        <Show when={query.isError && !known()}>
          <p class="text-xs text-ink/60">{t('sales.companyFailed')}</p>
        </Show>
        <Show when={isEmpty()}>
          <p class="text-xs text-ink/60">{t('sales.companyEmpty')}</p>
        </Show>
        <Show when={known()}>
          {(data) => (
            <div class="@container/quotes grid gap-4">
              <Group title={t('sales.quotes')} entries={data().quotes}>
                {(quote) => (
                  <QuoteRow quote={quote} today={data().today} hidesCompany />
                )}
              </Group>
              <div class="@container/stock grid gap-4">
                <Group title={t('stock.orders')} entries={data().orders}>
                  {(order) => <OrderRow order={order} hidesName />}
                </Group>
                <Group title={t('stock.devices')} entries={data().devices}>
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
          )}
        </Show>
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
    </section>
  );
}
