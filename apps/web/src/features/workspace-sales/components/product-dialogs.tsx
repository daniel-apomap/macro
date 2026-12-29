import { t } from '@app/lib/i18n';
import XIcon from '@icon/system/regular/x.svg';
import { Button, Input } from '@ui';
import { createSignal, For, Show } from 'solid-js';
import { createStore } from 'solid-js/store';
import { SettingsSelect } from '../../settings/components/settings-select';
import type { Item } from '../core/pricing';
import type { Product, ProductDraft } from '../core/stock';
import { DialogFrame } from './dialog-frame';
import { CheckboxRow, Field, FieldGroup, PriceInput } from './fields';
import { QuantityInput } from './quantity-input';

/** The select shows this entry until someone picks a catalogue item. */
const noItem = 'none';

/** A product's data and the catalogue items that ship it. */
export function ProductDialog(props: {
  product: Product | undefined;
  suppliers: string[];
  catalogItems: Pick<Item, 'id' | 'name' | 'ships'>[];
  isPending: boolean;
  onSave: (draft: ProductDraft) => void;
  onClose: () => void;
}) {
  const saved = props.product;
  const [draft, setDraft] = createStore<ProductDraft>({
    name: saved?.name ?? '',
    supplier: saved?.supplier ?? '',
    purchasePrice: saved?.purchasePrice ?? 0,
    minimum: saved?.minimum ?? 0,
    hasSerials: saved?.hasSerials ?? false,
    isActive: saved?.isActive ?? true,
    items: (saved?.items ?? []).map((item) => ({ ...item })),
  });
  const choices = () =>
    props.catalogItems.filter(
      (item) =>
        item.ships && !draft.items.some((entry) => entry.itemId === item.id)
    );
  const nameOf = (id: string) =>
    props.catalogItems.find((item) => item.id === id)?.name ?? id;
  return (
    <DialogFrame
      title={saved?.name ?? t('stock.newProduct')}
      submitLabel={t('workspaceSales.save')}
      canSubmit={draft.name.trim() !== ''}
      isPending={props.isPending}
      onSubmit={() =>
        props.onSave({
          ...draft,
          name: draft.name.trim(),
          supplier: draft.supplier.trim(),
        })
      }
      onClose={props.onClose}
    >
      <Field label={t('stock.productName')}>
        <Input
          required
          maxlength={120}
          value={draft.name}
          onInput={(event) => setDraft('name', event.currentTarget.value)}
        />
      </Field>
      <Field label={t('stock.supplier')}>
        <Input
          maxlength={120}
          list="sales-suppliers"
          value={draft.supplier}
          onInput={(event) => setDraft('supplier', event.currentTarget.value)}
        />
        <datalist id="sales-suppliers">
          <For each={props.suppliers}>{(name) => <option value={name} />}</For>
        </datalist>
      </Field>
      <div class="grid grid-cols-2 gap-4">
        <FieldGroup label={t('stock.purchasePrice')}>
          <PriceInput
            label={t('stock.purchasePrice')}
            value={draft.purchasePrice}
            onChange={(cents) => setDraft('purchasePrice', cents ?? 0)}
          />
        </FieldGroup>
        <FieldGroup label={t('stock.minimum')}>
          <QuantityInput
            label={t('stock.minimum')}
            min={0}
            max={100_000}
            value={draft.minimum}
            onChange={(minimum) => setDraft('minimum', minimum)}
          />
        </FieldGroup>
      </div>
      <CheckboxRow
        label={t('stock.hasSerials')}
        checked={draft.hasSerials}
        onChange={(hasSerials) => setDraft('hasSerials', hasSerials)}
      />
      <FieldGroup label={t('stock.soldAs')} hint={t('stock.soldAsHint')}>
        <div class="grid w-full gap-2">
          <For each={draft.items}>
            {(item, index) => (
              <div class="flex items-center gap-2">
                <span class="min-w-0 flex-1 truncate">
                  {nameOf(item.itemId)}
                </span>
                <QuantityInput
                  label={nameOf(item.itemId)}
                  value={item.quantity}
                  max={100_000}
                  onChange={(quantity) =>
                    setDraft('items', index(), 'quantity', quantity)
                  }
                />
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={t('sales.removeItem', {
                    name: nameOf(item.itemId),
                  })}
                  onClick={() =>
                    setDraft('items', (items) =>
                      items.filter((entry) => entry.itemId !== item.itemId)
                    )
                  }
                >
                  <XIcon class="size-3.5" />
                </Button>
              </div>
            )}
          </For>
          <Show when={choices().length > 0}>
            <SettingsSelect
              label={t('stock.linkItem')}
              options={[
                { id: noItem, name: t('stock.linkItem') },
                ...choices(),
              ]}
              value={noItem}
              onChange={(itemId) => {
                if (itemId !== noItem)
                  setDraft('items', draft.items.length, {
                    itemId,
                    quantity: 1,
                  });
              }}
            />
          </Show>
        </div>
      </FieldGroup>
      <Show when={saved}>
        <CheckboxRow
          label={t('stock.isActive')}
          checked={draft.isActive}
          onChange={(isActive) => setDraft('isActive', isActive)}
        />
      </Show>
    </DialogFrame>
  );
}

/** Corrects the shelf to what someone has counted. */
export function CountDialog(props: {
  product: Product;
  isPending: boolean;
  onSave: (count: { counted: number; note: string }) => void;
  onClose: () => void;
}) {
  const [counted, setCounted] = createSignal(props.product.onHand);
  const [note, setNote] = createSignal('');
  return (
    <DialogFrame
      title={t('stock.countTitle', { name: props.product.name })}
      detail={t('stock.countDetail', { count: props.product.onHand })}
      submitLabel={t('stock.book')}
      canSubmit={counted() !== props.product.onHand && note().trim() !== ''}
      isPending={props.isPending}
      onSubmit={() => props.onSave({ counted: counted(), note: note().trim() })}
      onClose={props.onClose}
    >
      <FieldGroup label={t('stock.counted')}>
        <QuantityInput
          label={t('stock.counted')}
          min={0}
          max={1_000_000}
          value={counted()}
          onChange={setCounted}
        />
      </FieldGroup>
      <Field label={t('stock.countReason')}>
        <Input
          required
          maxlength={200}
          placeholder={t('stock.countReasonPlaceholder')}
          value={note()}
          onInput={(event) => setNote(event.currentTarget.value)}
        />
      </Field>
    </DialogFrame>
  );
}
