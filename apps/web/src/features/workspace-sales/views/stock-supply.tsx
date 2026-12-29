import { t } from '@app/lib/i18n';
import { toast } from '@core/component/Toast/Toast';
import { Button } from '@ui';
import { createSignal, For, Show } from 'solid-js';
import { createStore } from 'solid-js/store';
import { DialogFrame } from '../components/dialog-frame';
import { ListSection } from '../components/list-section';
import { QuantityInput } from '../components/quantity-input';
import { formatCents } from '../core/format';
import { refusalText } from '../core/refusals';
import {
  freeUnits,
  missingUnits,
  type OrderSummary,
  type Stock,
} from '../core/stock';
import { contentsText } from '../core/stock-text';
import { useChangeStock, useOrderAction } from '../queries/stock';
import { OrderRow } from './stock-orders';

/** What to buy, what is on its way, and counting it in. */
export function StockSupply(props: { stock: Stock }) {
  const change = useChangeStock();
  const [counts, setCounts] = createStore<Record<string, number>>({});
  const [receiving, setReceiving] = createSignal<OrderSummary>();
  const missing = () =>
    props.stock.products.filter((product) => missingUnits(product) > 0);
  const countOf = (id: string) => {
    const product = props.stock.products.find((entry) => entry.id === id);
    return counts[id] ?? (product ? missingUnits(product) : 0);
  };
  const lines = () =>
    missing()
      .map(({ id }) => ({ productId: id, quantity: countOf(id) }))
      .filter((line) => line.quantity > 0);
  const supply = (status: OrderSummary['status']) =>
    props.stock.orders.filter(
      (order) => order.kind === 'supply' && order.status === status
    );
  const orderAll = () =>
    change.mutate(
      { path: 'orders/supply', body: { lines: lines() } },
      {
        onSuccess: () => toast.success(t('stock.supplyOrdered')),
        onError: (error) => toast.failure(refusalText(error)),
      }
    );
  return (
    <>
      <ListSection
        title={t('stock.missing')}
        count={missing().length}
        action={
          <Show when={missing().length > 0}>
            <Button
              variant="primary"
              size="sm"
              loading={change.isPending}
              disabled={lines().length === 0}
              onClick={orderAll}
            >
              {t('stock.orderAll')}
            </Button>
          </Show>
        }
      >
        <For
          each={missing()}
          fallback={
            <p class="px-3 text-sm text-ink/60">{t('stock.nothingMissing')}</p>
          }
        >
          {(product) => (
            <div class="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-edge-divider px-3 py-2.5">
              <div class="min-w-40 flex-1">
                <p>{product.name}</p>
                <p class="text-sm text-ink/60">
                  {t('stock.missingDetail', {
                    free: freeUnits(product),
                    minimum: product.minimum,
                  })}
                  <Show when={product.wanted > 0}>
                    {', '}
                    {t('stock.wanted', { count: product.wanted })}
                  </Show>
                </p>
              </div>
              <QuantityInput
                label={product.name}
                min={0}
                max={100_000}
                value={countOf(product.id)}
                onChange={(quantity) => setCounts(product.id, quantity)}
              />
              <span class="w-24 text-right text-sm tabular-nums text-ink/60">
                {formatCents(countOf(product.id) * product.purchasePrice)}
              </span>
            </div>
          )}
        </For>
      </ListSection>
      <Show when={supply('ordered').length > 0}>
        <ListSection
          title={t('stock.onItsWay')}
          count={supply('ordered').length}
        >
          <For each={supply('ordered')}>
            {(order) => (
              <div class="flex items-center gap-4 border-b border-edge-divider px-3 py-2.5">
                <div class="min-w-0 flex-1">
                  <p class="truncate">
                    {order.name || t('stock.unknownSupplier')}
                  </p>
                  <p class="truncate text-sm text-ink/60">
                    {order.number},{' '}
                    {contentsText({
                      lines: order.lines
                        .map((line) => ({
                          ...line,
                          quantity: line.quantity - line.received,
                        }))
                        .filter((line) => line.quantity > 0),
                    })}
                  </p>
                </div>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => setReceiving(order)}
                >
                  {t('stock.arrived')}
                </Button>
              </div>
            )}
          </For>
        </ListSection>
      </Show>
      <Show when={supply('received').length > 0}>
        <ListSection title={t('stock.orderReceived')}>
          <For each={supply('received').slice(0, 20)}>
            {(order) => <OrderRow order={order} />}
          </For>
        </ListSection>
      </Show>
      <Show when={receiving()} keyed>
        {(order) => (
          <ReceiveDialog
            order={order}
            onClose={() => setReceiving(undefined)}
          />
        )}
      </Show>
    </>
  );
}

function ReceiveDialog(props: { order: OrderSummary; onClose: () => void }) {
  const receive = useOrderAction();
  const open = props.order.lines
    .map((line) => ({ ...line, missing: line.quantity - line.received }))
    .filter((line) => line.missing > 0);
  const [counts, setCounts] = createStore<Record<string, number>>(
    Object.fromEntries(open.map((line) => [line.productId, line.missing]))
  );
  return (
    <DialogFrame
      title={t('stock.receiveTitle', { number: props.order.number })}
      detail={t('stock.receiveDetail')}
      submitLabel={t('stock.book')}
      canSubmit={open.some((line) => (counts[line.productId] ?? 0) > 0)}
      isPending={receive.isPending}
      onClose={props.onClose}
      onSubmit={() =>
        receive.mutate(
          {
            id: props.order.id,
            action: 'receive',
            body: {
              lines: open.map(({ productId }) => ({
                productId,
                quantity: counts[productId] ?? 0,
              })),
            },
          },
          {
            onSuccess: (order) => {
              props.onClose();
              toast.success(
                order.status === 'received'
                  ? t('stock.receivedAll')
                  : t('stock.receivedPart')
              );
            },
            onError: (error) => toast.failure(refusalText(error)),
          }
        )
      }
    >
      <For each={open}>
        {(line) => (
          <div class="flex items-center justify-between gap-3">
            <span class="min-w-0 truncate">{line.name}</span>
            <QuantityInput
              label={line.name}
              min={0}
              max={line.missing}
              value={counts[line.productId] ?? 0}
              onChange={(quantity) => setCounts(line.productId, quantity)}
            />
          </div>
        )}
      </For>
    </DialogFrame>
  );
}
