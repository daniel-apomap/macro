import { t } from '@app/lib/i18n';
import XIcon from '@icon/system/regular/x.svg';
import { Button, Tabs } from '@ui';
import { For, Show } from 'solid-js';
import { formatCents } from '../core/format';
import type { Item, Price, Selection } from '../core/pricing';
import { QuantityInput } from './quantity-input';

type Chosen = Selection['items'][number];

/** One chosen item with what it costs and what comes with it. */
export function ChosenItem(props: {
  chosen: Chosen;
  item: Item;
  price: Price;
  isIncluded: boolean;
  onChange: (change: Partial<Chosen>) => void;
  onRemove: () => void;
}) {
  const lines = () =>
    [...props.price.lines, ...props.price.optionalLines].filter(
      (line) => line.itemId === props.item.id
    );
  const main = () => lines().find((line) => line.kind === 'item');
  const most = () => props.item.maxQuantity ?? 9999;
  const amount = () => {
    if (props.isIncluded) return t('sales.included');
    const line = main();
    return line ? formatCents(line.amount) : t('sales.inBundle');
  };
  const adjustable = () =>
    main() ? props.item.extras.filter((extra) => extra.adjustable) : [];
  const setQuantity = (quantity: number) =>
    props.onChange({
      quantity,
      // Never more extras than units.
      extraQuantities: Object.fromEntries(
        Object.entries(props.chosen.extraQuantities).map(([id, count]) => [
          id,
          Math.min(count, quantity),
        ])
      ),
    });

  return (
    <div class="grid gap-1.5 border-b border-edge-divider py-3">
      <div class="flex flex-wrap items-center gap-x-3 gap-y-2">
        <span
          class="min-w-0 flex-1 text-base"
          classList={{ 'text-ink/60': props.chosen.optional }}
        >
          {props.item.name}
        </span>
        <Show when={most() > 1}>
          <div class="mobile:order-last mobile:w-full">
            <QuantityInput
              label={props.item.name}
              value={props.chosen.quantity}
              max={most()}
              onChange={setQuantity}
            />
          </div>
        </Show>
        <span class="w-24 text-right tabular-nums">{amount()}</span>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={t('sales.removeItem', { name: props.item.name })}
          onClick={props.onRemove}
        >
          <XIcon class="size-3.5" />
        </Button>
      </div>
      <div class="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-ink/60">
        <Tabs
          aria-label={t('sales.binding', { name: props.item.name })}
          size="sm"
          options={[
            { value: 'firm', label: t('sales.firm') },
            { value: 'optional', label: t('sales.option') },
          ]}
          value={props.chosen.optional ? 'optional' : 'firm'}
          onChange={(value) =>
            props.onChange({ optional: value === 'optional' })
          }
        />
        <For
          each={lines().filter(
            (line) =>
              line.kind !== 'item' &&
              !adjustable().some((extra) => line.key.endsWith(`:${extra.id}`))
          )}
        >
          {(line) => (
            <span>
              {line.name}: {formatCents(line.amount)}
            </span>
          )}
        </For>
        <For each={adjustable()}>
          {(extra) => (
            <span class="inline-flex items-center gap-2">
              {extra.name}
              <QuantityInput
                label={extra.name}
                min={0}
                max={props.chosen.quantity}
                value={
                  props.chosen.extraQuantities[extra.id] ??
                  props.chosen.quantity
                }
                onChange={(count) =>
                  props.onChange({
                    extraQuantities: {
                      ...props.chosen.extraQuantities,
                      [extra.id]: count,
                    },
                  })
                }
              />
              {formatCents(
                lines().find((line) => line.key.endsWith(`:${extra.id}`))
                  ?.amount ?? 0
              )}
            </span>
          )}
        </For>
      </div>
    </div>
  );
}
