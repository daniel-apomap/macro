import { t } from '@app/lib/i18n';
import { toast } from '@core/component/Toast/Toast';
import { fireAndForget } from '@core/util/fireAndForget';
import { Input } from '@ui';
import { createSignal, For, Show } from 'solid-js';
import { createStore } from 'solid-js/store';
import { CompanyPicker } from '../components/company-picker';
import { DialogFrame } from '../components/dialog-frame';
import { Field, FieldGroup } from '../components/fields';
import { ListRow, ListSection } from '../components/list-section';
import { QuantityInput } from '../components/quantity-input';
import { RecipientFields } from '../components/recipient-fields';
import { StatusText } from '../components/status-text';
import { type CompanyChoice, useSalesHost } from '../context/sales-host';
import { formatDay } from '../core/format';
import type { Recipient } from '../core/quote';
import { refusalText } from '../core/refusals';
import type { OrderSummary, Product, Stock } from '../core/stock';
import { contentsText, orderStatusTexts } from '../core/stock-text';
import { useCreateOrder } from '../queries/stock';

const columns =
  'grid-cols-[minmax(0,1fr)_auto] @[640px]/stock:grid-cols-[4.5rem_minmax(0,1fr)_9rem_6rem]';

export function OrderRow(props: { order: OrderSummary; hidesName?: boolean }) {
  const host = useSalesHost();
  const status = () => orderStatusTexts[props.order.status];
  return (
    <ListRow class={columns} onOpen={() => host.openOrder(props.order.id)}>
      <span class="hidden text-sm tabular-nums text-ink/60 @[640px]/stock:block">
        {props.order.number}
      </span>
      <span class="min-w-0">
        <span class="block truncate">
          {props.hidesName ? contentsText(props.order) : props.order.name}
        </span>
        <Show when={!props.hidesName}>
          <span class="block truncate text-sm text-ink/60">
            {contentsText(props.order)}
          </span>
        </Show>
      </span>
      <StatusText tone={status().tone}>{t(status().text)}</StatusText>
      <span class="hidden text-right text-sm text-ink/60 @[640px]/stock:block">
        {formatDay(
          (props.order.shippedAt ?? props.order.createdAt).slice(0, 10)
        )}
      </span>
    </ListRow>
  );
}

const groups = [
  { title: 'stock.toPack', statuses: ['packing'] },
  { title: 'stock.toRelease', statuses: ['new'] },
  { title: 'stock.unpaid', statuses: ['shipped'] },
  { title: 'stock.finished', statuses: ['paid', 'cancelled'] },
] as const;

/** Customers' orders in the order someone works through them. */
export function StockOrders(props: {
  stock: Stock;
  matches: (text: string) => boolean;
}) {
  const orders = () =>
    props.stock.orders.filter(
      (order) =>
        order.kind === 'customer' &&
        props.matches(
          `${order.number} ${order.name} ${contentsText(order)} ${order.trackingNumber ?? ''}`
        )
    );
  return (
    <Show
      when={orders().length > 0}
      fallback={
        <div class="grid gap-1 px-3 py-6">
          <h2 class="text-base font-medium">{t('stock.noOrders')}</h2>
          <p class="text-sm text-ink/60">{t('stock.noOrdersDetail')}</p>
        </div>
      }
    >
      <For each={groups}>
        {(group) => {
          const found = () =>
            orders().filter((order) =>
              (group.statuses as readonly string[]).includes(order.status)
            );
          return (
            <Show when={found().length > 0}>
              <ListSection title={t(group.title)} count={found().length}>
                <For each={found()}>
                  {(order) => <OrderRow order={order} />}
                </For>
              </ListSection>
            </Show>
          );
        }}
      </For>
    </Show>
  );
}

/** An order without a quote, such as a replacement. */
export function NewOrder(props: { products: Product[]; onClose: () => void }) {
  const host = useSalesHost();
  const [choice, setChoice] = createSignal<{
    company: CompanyChoice;
    recipient: Recipient;
  }>();
  const choose = async (company: CompanyChoice) => {
    const known = await host.readRecipient(company.id);
    setChoice({
      company,
      recipient: {
        ...known,
        street: '',
        postalCode: '',
        city: '',
        country: 'DE',
      },
    });
  };
  return (
    <Show
      when={choice()}
      fallback={
        <CompanyPicker
          title={t('stock.orderFor')}
          isPending={false}
          onChoose={(company) => fireAndForget(choose(company), 'sales-order')}
          onClose={props.onClose}
        />
      }
    >
      {(chosen) => (
        <OrderForm
          {...chosen()}
          products={props.products}
          onClose={props.onClose}
        />
      )}
    </Show>
  );
}

function OrderForm(props: {
  company: CompanyChoice;
  recipient: Recipient;
  products: Product[];
  onClose: () => void;
}) {
  const host = useSalesHost();
  const create = useCreateOrder();
  const [recipient, setRecipient] = createSignal(props.recipient);
  const [note, setNote] = createSignal('');
  const [counts, setCounts] = createStore<Record<string, number>>({});
  const lines = () =>
    Object.entries(counts)
      .filter(([, quantity]) => quantity > 0)
      .map(([productId, quantity]) => ({ productId, quantity }));
  return (
    <DialogFrame
      title={t('stock.newOrderFor', { name: props.company.name })}
      submitLabel={t('stock.createOrder')}
      canSubmit={lines().length > 0}
      isPending={create.isPending}
      onClose={props.onClose}
      onSubmit={() =>
        create.mutate(
          {
            companyId: props.company.id,
            recipient: recipient(),
            note: note().trim(),
            lines: lines(),
          },
          {
            onSuccess: (order) => host.openOrder(order.id),
            onError: (error) => toast.failure(refusalText(error)),
          }
        )
      }
    >
      <FieldGroup label={t('stock.products')}>
        <div class="grid w-full gap-2">
          <For each={props.products.filter((product) => product.isActive)}>
            {(product) => (
              <div class="flex items-center justify-between gap-3">
                <span class="min-w-0 truncate">{product.name}</span>
                <QuantityInput
                  label={product.name}
                  min={0}
                  max={100_000}
                  value={counts[product.id] ?? 0}
                  onChange={(quantity) => setCounts(product.id, quantity)}
                />
              </div>
            )}
          </For>
        </div>
      </FieldGroup>
      <RecipientFields recipient={recipient()} onChange={setRecipient} />
      <Field label={t('stock.note')}>
        <Input
          maxlength={1000}
          value={note()}
          onInput={(event) => setNote(event.currentTarget.value)}
        />
      </Field>
    </DialogFrame>
  );
}
