import { t } from '@app/lib/i18n';
import { salesFile } from '@app/lib/service-clients/service-sales/sales';
import { toast } from '@core/component/Toast/Toast';
import { fireAndForget } from '@core/util/fireAndForget';
import PrinterIcon from '@icon/system/regular/printer.svg';
import XIcon from '@icon/system/regular/x.svg';
import { queryReadyGate } from '@queries/gate';
import { Button, ConfirmDialog, Input, Tabs } from '@ui';
import { createMemo, createSignal, For, Match, Show, Switch } from 'solid-js';
import { createStore } from 'solid-js/store';
import { Field, FieldGroup } from '../components/fields';
import { ListSection } from '../components/list-section';
import { QuantityInput } from '../components/quantity-input';
import { RecipientFields } from '../components/recipient-fields';
import { StatusText } from '../components/status-text';
import { useSalesHost } from '../context/sales-host';
import { formatDay } from '../core/format';
import type { Recipient } from '../core/quote';
import { refusalText } from '../core/refusals';
import {
  type OrderDetails,
  type Product,
  parcelSizes,
  type Stock,
} from '../core/stock';
import { orderStatusTexts } from '../core/stock-text';
import {
  type OrderAction,
  useOrderAction,
  useOrderQuery,
  useStockQuery,
} from '../queries/stock';
import { SalesContent, SalesTopBar } from './sales-frame';

/** Opens the label in a tab, ready to print. */
async function printLabel(orderId: string): Promise<void> {
  const tab = window.open('', '_blank');
  try {
    const pdf = await salesFile(`orders/${orderId}/label`);
    const url = URL.createObjectURL(
      new Blob([pdf], { type: 'application/pdf' })
    );
    if (tab) tab.location.href = url;
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  } catch {
    tab?.close();
    toast.failure(t('sales.pdfFailed'));
  }
}

const trackingUrl = (number: string) =>
  `https://www.dhl.de/de/privatkunden/pakete-empfangen/verfolgen.html?piececode=${encodeURIComponent(number)}`;

export function OrderView(props: { orderId: string }) {
  const host = useSalesHost();
  const order = useOrderQuery(() => props.orderId);
  const stock = useStockQuery();
  const loaded = () =>
    queryReadyGate(order) && queryReadyGate(stock)
      ? { order: order.data, stock: stock.data }
      : undefined;
  return (
    <Switch
      fallback={
        <>
          <SalesTopBar title={t('stock.order')} />
          <p class="p-6 text-sm text-ink/60" role="status">
            {t('sales.loading')}
          </p>
        </>
      }
    >
      <Match when={loaded()}>{(data) => <LoadedOrder {...data()} />}</Match>
      <Match when={order.isError || stock.isError}>
        <SalesTopBar title={t('stock.order')} />
        <div class="grid justify-items-start gap-3 p-6">
          <p>{t('stock.orderLoadFailed')}</p>
          <Button variant="secondary" onClick={() => host.openStock('orders')}>
            {t('stock.toOrders')}
          </Button>
        </div>
      </Match>
    </Switch>
  );
}

function LoadedOrder(props: { order: OrderDetails; stock: Stock }) {
  const host = useSalesHost();
  const run = useOrderAction();
  const [isCancelling, setIsCancelling] = createSignal(false);
  const status = () => orderStatusTexts[props.order.status];
  const act = (action: OrderAction, message?: string) =>
    run.mutate(
      { id: props.order.id, ...action },
      {
        onSuccess: () => message && toast.success(message),
        onError: (error) => toast.failure(refusalText(error)),
      }
    );
  const isOpen = () =>
    props.order.status === 'new' || props.order.status === 'packing';
  return (
    <>
      <SalesTopBar
        onBack={() => host.openStock('orders')}
        title={
          <span class="flex min-w-0 items-center gap-2">
            <span class="shrink-0 font-medium">{props.order.number}</span>
            <span class="hidden truncate text-ink/60 @[640px]/split-header:block">
              {props.order.name}
            </span>
            <StatusText tone={status().tone}>{t(status().text)}</StatusText>
          </span>
        }
        actions={
          <>
            <Show when={isOpen()}>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setIsCancelling(true)}
              >
                {t('stock.cancelOrder')}
              </Button>
            </Show>
            <Show when={props.order.status === 'new'}>
              <Button
                variant="primary"
                size="sm"
                loading={run.isPending}
                onClick={() => act({ action: 'release', body: {} })}
              >
                {t('stock.release')}
              </Button>
            </Show>
            <Show when={props.order.status === 'shipped'}>
              <Button
                variant="primary"
                size="sm"
                loading={run.isPending}
                onClick={() =>
                  act({ action: 'pay', body: {} }, t('stock.markedPaid'))
                }
              >
                {t('stock.markPaid')}
              </Button>
            </Show>
          </>
        }
      />
      <SalesContent class="@container/stock">
        <div class="mx-auto grid max-w-4xl gap-6 px-3 py-5">
          <p class="flex flex-wrap items-center gap-x-4 gap-y-1 px-3 text-sm text-ink/60">
            <Show when={props.order.quote}>
              {(quote) => (
                <button
                  type="button"
                  class="underline underline-offset-2"
                  onClick={() => host.openQuote(quote().id)}
                >
                  {t('stock.fromQuote', { number: quote().number })}
                </button>
              )}
            </Show>
            <Show when={props.order.parent}>
              {(parent) => (
                <button
                  type="button"
                  class="underline underline-offset-2"
                  onClick={() => host.openOrder(parent().id)}
                >
                  {t('stock.restOf', { number: parent().number })}
                </button>
              )}
            </Show>
            <Show when={props.order.rest}>
              {(rest) => (
                <button
                  type="button"
                  class="underline underline-offset-2"
                  onClick={() => host.openOrder(rest().id)}
                >
                  {t('stock.restIn', { number: rest().number })}
                </button>
              )}
            </Show>
          </p>
          <Show when={props.order.note}>
            <p class="mx-3 rounded-xl bg-ink/4 px-3 py-2 text-sm">
              {t('stock.noteOnOrder', { note: props.order.note })}
            </p>
          </Show>
          <Show
            when={isOpen() && props.order.recipient}
            fallback={<FinishedOrder order={props.order} />}
            keyed
          >
            {(recipient) => (
              <Packing
                order={props.order}
                stock={props.stock}
                recipient={recipient}
                isPending={run.isPending}
                onShip={(action) =>
                  run.mutate(
                    { id: props.order.id, ...action },
                    {
                      onSuccess: (order) => {
                        toast.success(
                          order.rest
                            ? t('stock.shippedWithRest', {
                                number: order.rest.number,
                              })
                            : t('stock.shippedAll')
                        );
                        if (order.hasLabel)
                          fireAndForget(printLabel(order.id), 'sales-order');
                      },
                      onError: (error) => toast.failure(refusalText(error)),
                    }
                  )
                }
              />
            )}
          </Show>
        </div>
      </SalesContent>
      <ConfirmDialog
        open={isCancelling()}
        onOpenChange={setIsCancelling}
        tone="danger"
        title={t('stock.cancelTitle')}
        body={t('stock.cancelDetail')}
        confirmLabel={t('stock.cancelOrder')}
        onConfirm={() => {
          setIsCancelling(false);
          act({ action: 'cancel', body: {} });
        }}
      />
    </>
  );
}

function FinishedOrder(props: { order: OrderDetails }) {
  return (
    <div class="grid gap-6 px-3">
      <ListSection title={t('stock.contents')}>
        <For each={props.order.lines}>
          {(line) => (
            <p class="flex justify-between border-b border-edge-divider px-3 py-2.5">
              <span>{line.name}</span>
              <span class="tabular-nums">{line.quantity}</span>
            </p>
          )}
        </For>
      </ListSection>
      <Show when={props.order.serials.length > 0}>
        <ListSection title={t('stock.serials')}>
          <p class="px-3 tabular-nums">
            {props.order.serials.map((entry) => entry.serial).join(', ')}
          </p>
        </ListSection>
      </Show>
      <Show when={props.order.carrier}>
        {(carrier) => (
          <section class="grid justify-items-start gap-3 rounded-2xl border border-edge-muted p-4">
            <h2 class="font-medium">
              {carrier()}
              <Show when={props.order.shippedAt}>
                {(at) => <>, {formatDay(at().slice(0, 10))}</>}
              </Show>
            </h2>
            <p class="text-sm text-ink/60">
              {props.order.trackingNumber || t('stock.noTracking')}
              <Show when={props.order.isSample}> {t('stock.sampleLabel')}</Show>
            </p>
            <div class="flex flex-wrap gap-2">
              <Show when={props.order.hasLabel}>
                <Button
                  variant="secondary"
                  onClick={() =>
                    fireAndForget(printLabel(props.order.id), 'sales-order')
                  }
                >
                  <PrinterIcon class="size-4" />
                  {t('stock.printAgain')}
                </Button>
              </Show>
              <Show when={carrier() === 'DHL' && props.order.trackingNumber}>
                {(number) => (
                  <Button
                    variant="secondary"
                    onClick={() =>
                      window.open(
                        trackingUrl(number()),
                        '_blank',
                        'noopener,noreferrer'
                      )
                    }
                  >
                    {t('stock.track')}
                  </Button>
                )}
              </Show>
            </div>
          </section>
        )}
      </Show>
    </div>
  );
}

/** Fills a parcel: what goes in, which devices, and how it travels. */
function Packing(props: {
  order: OrderDetails;
  stock: Stock;
  recipient: Recipient;
  isPending: boolean;
  onShip: (action: Extract<OrderAction, { action: 'ship' }>) => void;
}) {
  const productOf = (id: string): Product | undefined =>
    props.stock.products.find((product) => product.id === id);
  const available = (line: { productId: string; quantity: number }) =>
    Math.min(line.quantity, productOf(line.productId)?.onHand ?? 0);

  const [counts, setCounts] = createStore<Record<string, number>>(
    Object.fromEntries(
      props.order.lines.map((line) => [line.productId, available(line)])
    )
  );
  const [serials, setSerials] = createSignal<
    { productId: string; serial: string }[]
  >([]);
  const [scanned, setScanned] = createSignal('');
  const [problem, setProblem] = createSignal('');
  const [recipient, setRecipient] = createSignal(props.recipient);
  const [carrier, setCarrier] = createSignal<'dhl' | 'other'>('dhl');
  const units = props.order.lines.reduce((sum, line) => sum + line.quantity, 0);
  const [size, setSize] = createSignal<'s' | 'm' | 'l'>(units > 4 ? 'm' : 's');
  const [carrierName, setCarrierName] = createSignal('');
  const [trackingNumber, setTrackingNumber] = createSignal('');

  const countOf = (id: string) => counts[id] ?? 0;
  /** Devices whose serial numbers still have to be scanned. */
  const unscanned = createMemo(() =>
    props.order.lines
      .filter((line) => productOf(line.productId)?.hasSerials)
      .map((line) => ({
        ...line,
        missing:
          countOf(line.productId) -
          serials().filter((entry) => entry.productId === line.productId)
            .length,
      }))
      .filter((line) => line.missing > 0)
  );
  const hasDevices = () =>
    props.order.lines.some(
      (line) =>
        productOf(line.productId)?.hasSerials && countOf(line.productId) > 0
    );
  const rest = () =>
    props.order.lines.reduce(
      (sum, line) => sum + line.quantity - countOf(line.productId),
      0
    );

  const setCount = (productId: string, quantity: number) => {
    setCounts(productId, quantity);
    // Fewer units need fewer numbers; the ones scanned first stay.
    let left = quantity;
    setSerials((current) =>
      current.filter((entry) => {
        if (entry.productId !== productId) return true;
        left -= 1;
        return left >= 0;
      })
    );
  };
  const scan = () => {
    const serial = scanned().trim().replace(/\s+/g, '').toUpperCase();
    if (!serial) return;
    const known = props.stock.devices.find(
      (device) => device.serial === serial
    );
    const refuse = (text: string) => {
      setProblem(text);
      setScanned('');
    };
    if (serials().some((entry) => entry.serial === serial))
      return refuse(t('stock.scannedTwice', { serial }));
    if (known && known.status !== 'in_stock')
      return refuse(
        t('stock.scannedElsewhere', { serial, name: known.companyName })
      );
    // A new number belongs to the device that is still missing one.
    const target = known
      ? unscanned().find((line) => line.productId === known.productId)
      : unscanned()[0];
    if (!target) return refuse(t('stock.scannedWrong', { serial }));
    setSerials([...serials(), { productId: target.productId, serial }]);
    setProblem('');
    setScanned('');
  };

  /** What keeps the parcel from leaving, in the order to do it. */
  const missing = () => {
    if (props.order.status === 'new') return t('stock.releaseFirst');
    const total = props.order.lines.reduce(
      (sum, line) => sum + countOf(line.productId),
      0
    );
    if (props.order.lines.length > 0 && total === 0)
      return t('stock.nothingToShip');
    const devices = unscanned().reduce((sum, line) => sum + line.missing, 0);
    if (devices > 0) return t('stock.scanMore', { count: devices });
    const { street, postalCode, city } = recipient();
    if (!street || !postalCode || !city) return t('stock.addressMissing');
    if (carrier() === 'other' && !carrierName().trim())
      return t('stock.carrierMissing');
    return undefined;
  };

  return (
    <div class="grid items-start gap-6 @[800px]/stock:grid-cols-[minmax(0,1fr)_340px]">
      <div class="grid gap-6">
        <ListSection title={t('stock.whatGoesIn')}>
          <For each={props.order.lines}>
            {(line) => (
              <div class="flex items-center gap-4 border-b border-edge-divider px-3 py-2.5">
                <div class="min-w-0 flex-1">
                  <p>{line.name}</p>
                  <p class="text-sm text-ink/60">
                    {available(line) < line.quantity
                      ? t('stock.onlySome', {
                          count: available(line),
                          total: line.quantity,
                        })
                      : t('stock.orderedAndThere', {
                          count: line.quantity,
                          there: productOf(line.productId)?.onHand ?? 0,
                        })}
                  </p>
                </div>
                <QuantityInput
                  label={line.name}
                  min={0}
                  max={available(line)}
                  value={countOf(line.productId)}
                  onChange={(quantity) => setCount(line.productId, quantity)}
                />
              </div>
            )}
          </For>
        </ListSection>
        <Show when={hasDevices()}>
          <ListSection title={t('stock.serials')}>
            <div class="grid gap-3 px-3">
              <form
                class="flex gap-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  scan();
                }}
              >
                <Input
                  aria-label={t('stock.serial')}
                  autocomplete="off"
                  placeholder={
                    unscanned()[0]
                      ? t('stock.scanFor', { name: unscanned()[0]?.name ?? '' })
                      : t('stock.allScanned')
                  }
                  disabled={unscanned().length === 0}
                  value={scanned()}
                  onInput={(event) => {
                    setScanned(event.currentTarget.value);
                    setProblem('');
                  }}
                />
                <Button
                  type="submit"
                  variant="secondary"
                  disabled={!scanned().trim()}
                >
                  {t('sales.add')}
                </Button>
              </form>
              <p class="text-sm text-failure empty:hidden" role="alert">
                {problem()}
              </p>
              <ul class="flex flex-wrap gap-2">
                <For each={serials()}>
                  {(entry) => (
                    <li class="flex items-center gap-1 rounded-full bg-ink/6 py-0.5 pl-3 pr-1 text-sm tabular-nums">
                      {entry.serial}
                      <Button
                        variant="ghost"
                        size="icon-xs"
                        aria-label={t('sales.removeItem', {
                          name: entry.serial,
                        })}
                        onClick={() =>
                          setSerials(
                            serials().filter((other) => other !== entry)
                          )
                        }
                      >
                        <XIcon class="size-3" />
                      </Button>
                    </li>
                  )}
                </For>
              </ul>
            </div>
          </ListSection>
        </Show>
      </div>

      <aside class="grid gap-4 rounded-2xl border border-edge-muted p-4">
        <h2 class="font-medium">
          {t('stock.shipTo', { name: recipient().company })}
        </h2>
        <RecipientFields recipient={recipient()} onChange={setRecipient} />
        <Tabs
          aria-label={t('stock.carrier')}
          fullWidth
          options={[
            { value: 'dhl', label: 'DHL' },
            { value: 'other', label: t('stock.otherCarrier') },
          ]}
          value={carrier()}
          onChange={setCarrier}
        />
        <Show
          when={carrier() === 'dhl'}
          fallback={
            <div class="grid gap-3">
              <Field label={t('stock.carrier')}>
                <Input
                  maxlength={80}
                  value={carrierName()}
                  onInput={(event) => setCarrierName(event.currentTarget.value)}
                />
              </Field>
              <Field label={t('stock.trackingNumber')}>
                <Input
                  maxlength={80}
                  value={trackingNumber()}
                  onInput={(event) =>
                    setTrackingNumber(event.currentTarget.value)
                  }
                />
              </Field>
            </div>
          }
        >
          <FieldGroup label={t('stock.parcelSize')}>
            <Tabs
              aria-label={t('stock.parcelSize')}
              fullWidth
              options={parcelSizes.map((parcel) => ({
                value: parcel.id,
                label: t(`stock.size_${parcel.id}`),
              }))}
              value={size()}
              onChange={setSize}
            />
          </FieldGroup>
          <Show when={parcelSizes.find((parcel) => parcel.id === size())}>
            {(parcel) => (
              <p class="text-sm text-ink/60">
                {t('stock.sizeDetail', {
                  size: `${parcel().length} × ${parcel().width} × ${parcel().height} cm`,
                  weight: parcel().weight / 1000,
                })}
              </p>
            )}
          </Show>
        </Show>
        <Show when={rest() > 0 && rest() < units}>
          <p class="text-sm">{t('stock.restFollows', { count: rest() })}</p>
        </Show>
        <Button
          variant="primary"
          class="w-full"
          loading={props.isPending}
          disabled={missing() !== undefined}
          onClick={() =>
            props.onShip({
              action: 'ship',
              body: {
                lines: props.order.lines
                  .map(({ productId }) => ({
                    productId,
                    quantity: countOf(productId),
                  }))
                  .filter((line) => line.quantity > 0),
                serials: serials(),
                recipient: recipient(),
                carrier:
                  carrier() === 'dhl'
                    ? { kind: 'dhl', size: size() }
                    : {
                        kind: 'other',
                        name: carrierName().trim(),
                        trackingNumber: trackingNumber().trim(),
                      },
              },
            })
          }
        >
          {carrier() === 'dhl'
            ? t('stock.printAndShip')
            : t('stock.bookShipped')}
        </Button>
        <p class="text-center text-xs text-ink/60 empty:hidden" role="status">
          {missing()}
        </p>
      </aside>
    </div>
  );
}
