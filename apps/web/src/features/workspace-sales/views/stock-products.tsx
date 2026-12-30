import { t } from '@app/lib/i18n';
import { toast } from '@core/component/Toast/Toast';
import DotsIcon from '@icon/system/regular/dots-three.svg';
import { queryReadyGate } from '@queries/gate';
import { Dropdown } from '@ui';
import { createSignal, For, Show } from 'solid-js';
import { CountDialog, ProductDialog } from '../components/product-dialogs';
import { formatCents } from '../core/format';
import { refusalText } from '../core/refusals';
import { freeUnits, type Product, type Stock } from '../core/stock';
import { useSalesCatalogQuery } from '../queries/catalog';
import { type StockChange, useChangeStock } from '../queries/stock';

/** How much is free, next to the minimum it should not fall below. */
function FreeBar(props: { product: Product }) {
  const free = () => freeUnits(props.product);
  const scale = () => Math.max(props.product.minimum * 2, free(), 1);
  const percent = (value: number) =>
    `${Math.min(100, Math.max(0, (100 * value) / scale()))}%`;
  const color = () => {
    if (free() < 0) return 'bg-failure';
    return free() < props.product.minimum ? 'bg-warning' : 'bg-success';
  };
  return (
    <span class="flex items-center gap-3">
      <span class="w-20 whitespace-nowrap text-right tabular-nums">
        <span classList={{ 'text-failure': free() < 0 }}>{free()}</span>
        <span class="text-ink/50"> / {props.product.minimum}</span>
      </span>
      <span
        aria-hidden="true"
        class="relative hidden h-1.5 w-20 rounded-full bg-ink/8 @[640px]/stock:block"
      >
        <span
          class={`absolute inset-y-0 left-0 rounded-full ${color()}`}
          style={{ width: percent(free()) }}
        />
        <span
          class="absolute -inset-y-0.5 w-px bg-ink/50"
          style={{ left: percent(props.product.minimum) }}
        />
      </span>
    </span>
  );
}

/** The shelf: what is there, promised, and on its way. */
export function StockProducts(props: {
  stock: Stock;
  matches: (text: string) => boolean;
  /** Opened from the page's own button. */
  isAdding: boolean;
  onAdded: () => void;
}) {
  const catalog = useSalesCatalogQuery();
  const change = useChangeStock();
  const [editing, setEditing] = createSignal<Product>();
  const [counting, setCounting] = createSignal<Product>();
  const shown = () =>
    props.stock.products.filter((product) =>
      props.matches(`${product.name} ${product.supplier}`)
    );
  const value = () =>
    props.stock.products.reduce(
      (sum, product) => sum + product.onHand * product.purchasePrice,
      0
    );
  const suppliers = () => [
    ...new Set(props.stock.products.map((product) => product.supplier)),
  ];
  const save = (request: StockChange, name: string, onDone: () => void) =>
    change.mutate(request, {
      onSuccess: () => {
        onDone();
        toast.success(t('workspaceSales.catalogSaved', { name }));
      },
      onError: (error) => toast.failure(refusalText(error)),
    });
  const cell = 'px-2 py-2.5 text-right tabular-nums';
  /** For columns that need more room than a phone has. */
  const roomyCell = 'hidden @[640px]/stock:table-cell';
  return (
    <>
      <p class="px-3 text-sm text-ink/60">
        {t('stock.value', { amount: formatCents(value()) })}
      </p>
      <Show
        when={shown().length > 0}
        fallback={
          <p class="px-3 text-sm text-ink/60">{t('stock.noProductsYet')}</p>
        }
      >
        <div class="overflow-x-auto px-1">
          <table class="w-full border-collapse text-sm">
            <thead class="text-xs text-ink/60">
              <tr class="border-b border-edge-muted">
                <th class="px-2 py-2 text-left font-normal">
                  {t('stock.product')}
                </th>
                <th class="px-2 py-2 text-left font-normal">
                  {t('stock.freeAndMinimum')}
                </th>
                <th class="px-2 py-2 text-right font-normal">
                  {t('stock.onHand')}
                </th>
                <th class="hidden px-2 py-2 text-right font-normal @[640px]/stock:table-cell">
                  {t('stock.reserved')}
                </th>
                <th class="hidden px-2 py-2 text-right font-normal @[640px]/stock:table-cell">
                  {t('stock.incoming')}
                </th>
                <th class="hidden px-2 py-2 text-right font-normal @[640px]/stock:table-cell">
                  {t('stock.purchasePrice')}
                </th>
                <th>
                  <span class="sr-only">{t('sales.moreActions')}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              <For each={shown()}>
                {(product) => (
                  <tr
                    class="border-b border-edge-divider"
                    classList={{ 'text-ink/50': !product.isActive }}
                  >
                    <td class="px-2 py-2.5">
                      <span class="block text-base">{product.name}</span>
                      <span class="block text-xs text-ink/60">
                        {product.supplier}
                      </span>
                    </td>
                    <td class="px-2 py-2.5">
                      <FreeBar product={product} />
                    </td>
                    <td class={cell}>{product.onHand}</td>
                    <td class={`${cell} ${roomyCell}`}>{product.reserved}</td>
                    <td class={`${cell} ${roomyCell}`}>{product.incoming}</td>
                    <td class={`${cell} ${roomyCell}`}>
                      {formatCents(product.purchasePrice)}
                    </td>
                    <td class="py-1.5 text-right">
                      <Dropdown>
                        <Dropdown.Trigger
                          variant="ghost"
                          size="icon-sm"
                          aria-label={t('stock.actionsFor', {
                            name: product.name,
                          })}
                        >
                          <DotsIcon class="size-4" />
                        </Dropdown.Trigger>
                        <Dropdown.Content class="min-w-44">
                          <Dropdown.Group>
                            <Dropdown.Item
                              onSelect={() => setCounting(product)}
                            >
                              {t('stock.correct')}
                            </Dropdown.Item>
                            <Dropdown.Item onSelect={() => setEditing(product)}>
                              {t('sales.edit')}
                            </Dropdown.Item>
                          </Dropdown.Group>
                        </Dropdown.Content>
                      </Dropdown>
                    </td>
                  </tr>
                )}
              </For>
            </tbody>
          </table>
        </div>
      </Show>
      <Show when={props.isAdding || editing()}>
        <ProductDialog
          product={editing()}
          suppliers={suppliers().filter(Boolean)}
          catalogItems={
            queryReadyGate(catalog) ? catalog.data.catalog.items : []
          }
          isPending={change.isPending}
          onClose={() => {
            setEditing(undefined);
            props.onAdded();
          }}
          onSave={(draft) => {
            const product = editing();
            save(
              product
                ? { path: `products/${product.id}`, method: 'PUT', body: draft }
                : { path: 'products', body: draft },
              draft.name,
              () => {
                setEditing(undefined);
                props.onAdded();
              }
            );
          }}
        />
      </Show>
      {/* Keyed: the closing dialog still reads its product. */}
      <Show when={counting()} keyed>
        {(product) => (
          <CountDialog
            product={product}
            isPending={change.isPending}
            onClose={() => setCounting(undefined)}
            onSave={(body) =>
              save(
                { path: `products/${product.id}/count`, body },
                product.name,
                () => setCounting(undefined)
              )
            }
          />
        )}
      </Show>
    </>
  );
}
