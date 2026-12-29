import { t } from '@app/lib/i18n';
import PlusIcon from '@icon/system/regular/plus.svg';
import XIcon from '@icon/system/regular/x.svg';
import { Button, Input, Tabs } from '@ui';
import { createSignal, For, Show } from 'solid-js';
import { createStore, produce } from 'solid-js/store';
import { SettingsSelect } from '../../settings/components/settings-select';
import { EntryDialog } from '../components/entry-dialog';
import {
  CheckboxRow,
  EntryChoices,
  Field,
  FieldGroup,
  PriceInput,
} from '../components/fields';
import { PriceStart } from '../components/price-start';
import {
  entriesUsing,
  itemExample,
  newEntryId,
  withEntry,
  withItemFrom,
  withoutEntry,
} from '../core/catalog-edit';
import { dayAfter, formatDay, formatNames, today } from '../core/format';
import {
  type BillingPeriod,
  catalogSchema,
  type Item,
  type ItemExtra,
} from '../core/pricing';
import { copyOf, type EditorProps } from './editor';

const newItem = (): Item => ({
  id: 'new',
  name: '',
  active: true,
  kind: 'accessory',
  price: 0,
  firstUnitPrice: null,
  planPrices: {},
  billing: 'once',
  unit: t('workspaceSales.unitDefault'),
  maxQuantity: null,
  ships: true,
  requiredItemIds: [],
  extras: [],
  usage: null,
});

const shippedKinds: ReadonlySet<Item['kind']> = new Set([
  'device',
  'accessory',
  'supply',
]);

const billingPeriods = (): { value: BillingPeriod; label: string }[] => [
  { value: 'once', label: t('workspaceSales.billingOnce') },
  { value: 'month', label: t('workspaceSales.billingMonth') },
  { value: 'year', label: t('workspaceSales.billingYear') },
];

export function ItemDialog(props: EditorProps<Item>) {
  const saved = props.entry;
  const [item, setItem] = createStore<Item>(copyOf(saved ?? newItem()));
  const [startDate, setStartDate] = createSignal<string | null>(null);

  const edited = (): Item => ({
    ...copyOf(item),
    name: item.name.trim(),
    id: saved?.id ?? newEntryId(item.name, props.catalog.items),
  });
  const next = () => {
    const date = startDate();
    return date === null
      ? withEntry(props.catalog, 'items', edited())
      : withItemFrom(props.catalog, edited(), date, () => crypto.randomUUID());
  };
  const canSave = () => catalogSchema.safeParse(next()).success;
  const save = () => {
    const date = startDate();
    const { name } = edited();
    props.onSave(
      next(),
      date === null
        ? t('workspaceSales.catalogSaved', { name })
        : t('workspaceSales.catalogPlanned', { name, date: formatDay(date) })
    );
  };

  const [hasPlanPrices, setHasPlanPrices] = createSignal(
    Object.keys(item.planPrices).length > 0
  );
  const choosePlanPrices = (isChosen: boolean) => {
    setHasPlanPrices(isChosen);
    if (!isChosen)
      setItem(
        produce((draft) => {
          draft.planPrices = {};
        })
      );
  };
  const setPlanPrice = (planId: string, cents: number | null) =>
    setItem(
      produce((draft) => {
        if (cents === null) delete draft.planPrices[planId];
        else draft.planPrices[planId] = cents;
      })
    );
  const [needsItems, setNeedsItems] = createSignal(
    item.requiredItemIds.length > 0
  );
  const otherItems = () =>
    props.catalog.items.filter((entry) => entry.id !== saved?.id);
  const addExtra = () =>
    setItem('extras', item.extras.length, {
      id: newEntryId('extra', item.extras),
      name: '',
      price: 0,
      billing: 'once',
      per: 'unit',
      adjustable: false,
    });

  /** The item with everything its example adds up. */
  const exampleSubject = () => {
    const { name, extras, ships } = edited();
    const names = extras.map((extra) => extra.name);
    if (ships && props.catalog.shippingPrice > 0)
      names.push(t('workspaceSales.shipping'));
    return names.length > 0
      ? t('workspaceSales.exampleWith', { name, names: formatNames(names) })
      : name;
  };
  const removal = () => {
    if (!saved) return undefined;
    return {
      usedBy: entriesUsing(props.catalog, 'items', saved.id),
      onDelete: () =>
        props.onSave(
          withoutEntry(props.catalog, 'items', saved.id),
          t('workspaceSales.catalogDeleted', { name: saved.name })
        ),
    };
  };

  return (
    <EntryDialog
      title={saved?.name ?? t('workspaceSales.createItem')}
      canSave={canSave()}
      saving={props.saving}
      onSave={save}
      onClose={props.onClose}
      removal={removal()}
      example={
        canSave()
          ? {
              subject: exampleSubject(),
              price: itemExample(props.catalog, edited()),
              comparison: 'before',
            }
          : undefined
      }
    >
      <Field label={t('workspaceSales.name')}>
        <Input
          required
          maxlength={120}
          value={item.name}
          onInput={(event) => setItem('name', event.currentTarget.value)}
        />
      </Field>
      <FieldGroup label={t('workspaceSales.kind')}>
        <Tabs
          aria-label={t('workspaceSales.kind')}
          size="sm"
          wrap
          options={[
            { value: 'device', label: t('workspaceSales.kindDevice') },
            { value: 'module', label: t('workspaceSales.kindModule') },
            { value: 'service', label: t('workspaceSales.kindService') },
            { value: 'accessory', label: t('workspaceSales.kindAccessory') },
            { value: 'supply', label: t('workspaceSales.kindSupply') },
          ]}
          value={item.kind}
          onChange={(kind) => setItem({ kind, ships: shippedKinds.has(kind) })}
        />
      </FieldGroup>
      <div class="grid grid-cols-2 gap-4 mobile:grid-cols-1">
        <FieldGroup label={t('workspaceSales.price')}>
          <PriceInput
            label={t('workspaceSales.price')}
            value={item.price}
            onChange={(cents) => setItem('price', cents ?? 0)}
          />
        </FieldGroup>
        <Field label={t('workspaceSales.unit')}>
          <Input
            required
            maxlength={40}
            value={item.unit}
            onInput={(event) => setItem('unit', event.currentTarget.value)}
          />
        </Field>
      </div>
      <FieldGroup label={t('workspaceSales.billing')}>
        <Tabs
          aria-label={t('workspaceSales.billing')}
          size="sm"
          wrap
          options={[
            ...billingPeriods(),
            { value: 'plan', label: t('workspaceSales.billingPlan') },
          ]}
          value={item.billing}
          onChange={(billing) => setItem('billing', billing)}
        />
      </FieldGroup>
      <CheckboxRow
        label={t('workspaceSales.ships')}
        checked={item.ships}
        onChange={(ships) => setItem('ships', ships)}
      />
      <CheckboxRow
        label={t('workspaceSales.firstUnit')}
        checked={item.firstUnitPrice !== null}
        onChange={(differs) =>
          setItem('firstUnitPrice', differs ? item.price : null)
        }
      />
      <Show when={item.firstUnitPrice !== null}>
        <FieldGroup label={t('workspaceSales.firstUnitPrice')}>
          <PriceInput
            label={t('workspaceSales.firstUnitPrice')}
            value={item.firstUnitPrice}
            onChange={(cents) => setItem('firstUnitPrice', cents ?? 0)}
          />
        </FieldGroup>
      </Show>
      <Show when={props.catalog.plans.length > 0}>
        <CheckboxRow
          label={t('workspaceSales.planPrices')}
          checked={hasPlanPrices()}
          onChange={choosePlanPrices}
        />
      </Show>
      <Show when={hasPlanPrices()}>
        <FieldGroup
          label={t('workspaceSales.planPrices')}
          hint={t('workspaceSales.planPricesHint')}
        >
          <PlanPrices
            plans={props.catalog.plans}
            prices={item.planPrices}
            onChange={setPlanPrice}
          />
        </FieldGroup>
      </Show>
      <FieldGroup label={t('workspaceSales.extras')}>
        <For each={item.extras}>
          {(extra, index) => (
            <ExtraFields
              extra={extra}
              onChange={(change) => setItem('extras', index(), change)}
              onRemove={() =>
                setItem('extras', (extras) =>
                  extras.filter((existing) => existing.id !== extra.id)
                )
              }
            />
          )}
        </For>
        <Button variant="secondary" size="sm" onClick={addExtra}>
          <PlusIcon class="size-4" />
          {t('workspaceSales.extraAdd')}
        </Button>
      </FieldGroup>
      <Show when={otherItems().length > 0}>
        <CheckboxRow
          label={t('workspaceSales.needsItems')}
          checked={needsItems()}
          onChange={(isChosen) => {
            setNeedsItems(isChosen);
            if (!isChosen) setItem('requiredItemIds', []);
          }}
        />
      </Show>
      <Show when={needsItems()}>
        <FieldGroup
          label={t('workspaceSales.requiredItems')}
          hint={t('workspaceSales.requiredItemsHint')}
        >
          <EntryChoices
            entries={otherItems()}
            chosen={item.requiredItemIds}
            onChange={(ids) => setItem('requiredItemIds', ids)}
          />
        </FieldGroup>
      </Show>
      <Show when={saved}>
        <PriceStart
          date={startDate()}
          earliest={dayAfter(today())}
          onChange={setStartDate}
        />
      </Show>
    </EntryDialog>
  );
}

/** A price for each plan; an empty one leaves the usual price. */
export function PlanPrices(props: {
  plans: { id: string; name: string }[];
  prices: Record<string, number>;
  label?: (plan: { id: string; name: string }) => string;
  onChange: (planId: string, cents: number | null) => void;
}) {
  return (
    <div class="grid w-full gap-2">
      <For each={props.plans}>
        {(plan) => (
          <div class="flex items-center justify-between gap-3">
            <span class="min-w-0 truncate text-ink-muted">
              {props.label?.(plan) ?? plan.name}
            </span>
            <PriceInput
              label={plan.name}
              value={props.prices[plan.id] ?? null}
              onChange={(cents) => props.onChange(plan.id, cents)}
            />
          </div>
        )}
      </For>
    </div>
  );
}

function ExtraFields(props: {
  extra: ItemExtra;
  onChange: (change: Partial<ItemExtra>) => void;
  onRemove: () => void;
}) {
  return (
    <div class="grid w-full gap-2 rounded-lg bg-ink/4 p-3">
      <div class="flex items-center gap-2">
        <Input
          required
          maxlength={120}
          aria-label={t('workspaceSales.extraName')}
          placeholder={t('workspaceSales.extraName')}
          value={props.extra.name}
          onInput={(event) =>
            props.onChange({ name: event.currentTarget.value })
          }
        />
        <PriceInput
          label={t('workspaceSales.extraPrice')}
          value={props.extra.price}
          onChange={(cents) => props.onChange({ price: cents ?? 0 })}
        />
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={t('workspaceSales.extraRemove', {
            name: props.extra.name,
          })}
          onClick={props.onRemove}
        >
          <XIcon class="size-3.5" />
        </Button>
      </div>
      <div class="flex flex-wrap items-center gap-2">
        <SettingsSelect
          class="min-w-36"
          label={t('workspaceSales.extraBilling')}
          options={billingPeriods().map(({ value, label }) => ({
            id: value,
            name: label,
          }))}
          value={props.extra.billing}
          onChange={(id) => {
            const period = billingPeriods().find(({ value }) => value === id);
            if (period) props.onChange({ billing: period.value });
          }}
        />
        <SettingsSelect
          class="min-w-36"
          label={t('workspaceSales.extraScope')}
          options={[
            { id: 'unit', name: t('workspaceSales.extraPerUnit') },
            { id: 'order', name: t('workspaceSales.extraPerOrder') },
          ]}
          value={props.extra.per}
          onChange={(id) =>
            props.onChange({ per: id === 'order' ? 'order' : 'unit' })
          }
        />
        <Show when={props.extra.per === 'unit'}>
          <CheckboxRow
            label={t('workspaceSales.extraAdjustable')}
            checked={props.extra.adjustable}
            onChange={(adjustable) => props.onChange({ adjustable })}
          />
        </Show>
      </div>
    </div>
  );
}
