import { t } from '@app/lib/i18n';
import { Input, Tabs } from '@ui';
import { Match, Show, Switch } from 'solid-js';
import { createStore, produce } from 'solid-js/store';
import { SettingsSelect } from '../../settings/components/settings-select';
import { EntryDialog } from '../components/entry-dialog';
import {
  EntryChoices,
  Field,
  FieldGroup,
  PriceInput,
  WholeNumberInput,
} from '../components/fields';
import {
  type EntryKind,
  freeUnits,
  groupExample,
  newEntryId,
  promotionExample,
  separatePrice,
  withEntry,
  withoutEntry,
} from '../core/catalog-edit';
import { formatCents } from '../core/format';
import {
  type Bundle,
  catalogSchema,
  type Group,
  type Promotion,
} from '../core/pricing';
import { copyOf, type EditorProps } from './editor';
import { PlanPrices } from './item-dialog';

/** Deleting a discount, promotion or bundle, which no other entry refers to. */
function removalOf(
  props: EditorProps<{ id: string; name: string }>,
  kind: EntryKind
) {
  const { entry } = props;
  if (!entry) return undefined;
  return {
    usedBy: [],
    onDelete: () =>
      props.onSave(
        withoutEntry(props.catalog, kind, entry.id),
        t('workspaceSales.catalogDeleted', { name: entry.name })
      ),
  };
}

export function GroupDialog(props: EditorProps<Group>) {
  const [group, setGroup] = createStore<Group>(
    copyOf(
      props.entry ?? {
        id: 'new',
        name: '',
        active: true,
        planPrices: {},
        itemPrices: {},
        freeItemIds: [],
      }
    )
  );
  const edited = (): Group => ({
    ...copyOf(group),
    name: group.name.trim(),
    id: props.entry?.id ?? newEntryId(group.name, props.catalog.groups),
  });
  const next = () => withEntry(props.catalog, 'groups', edited());
  const canSave = () =>
    Object.keys(group.planPrices).length > 0 &&
    catalogSchema.safeParse(next()).success;
  const yearlyPlans = () =>
    props.catalog.plans.filter((plan) => plan.yearlyPrice !== null);

  const example = () => {
    if (!canSave()) return undefined;
    const price = groupExample(props.catalog, edited());
    const plan = props.catalog.plans.find(
      (entry) => entry.id in group.planPrices
    );
    if (!price || !plan) return undefined;
    return { subject: plan.name, price, comparison: 'list' as const };
  };

  return (
    <EntryDialog
      title={props.entry?.name ?? t('workspaceSales.createGroup')}
      canSave={canSave()}
      saving={props.saving}
      onSave={() =>
        props.onSave(
          next(),
          t('workspaceSales.catalogSaved', { name: edited().name })
        )
      }
      onClose={props.onClose}
      removal={removalOf(props, 'groups')}
      example={example()}
    >
      <Field label={t('workspaceSales.name')}>
        <Input
          required
          maxlength={120}
          value={group.name}
          onInput={(event) => setGroup('name', event.currentTarget.value)}
        />
      </Field>
      <FieldGroup
        label={t('workspaceSales.groupPlanPrices')}
        hint={t('workspaceSales.groupPlanPricesHint')}
      >
        <PlanPrices
          plans={yearlyPlans()}
          prices={group.planPrices}
          label={(plan) => {
            const list = props.catalog.plans.find(({ id }) => id === plan.id);
            return t('workspaceSales.groupListPrice', {
              plan: plan.name,
              price: formatCents(list?.yearlyPrice ?? 0),
            });
          }}
          onChange={(planId, cents) =>
            setGroup(
              produce((draft) => {
                if (cents === null) delete draft.planPrices[planId];
                else draft.planPrices[planId] = cents;
              })
            )
          }
        />
      </FieldGroup>
      <FieldGroup label={t('workspaceSales.groupFreeItems')}>
        <EntryChoices
          entries={props.catalog.items.filter(
            (item) => item.kind === 'service'
          )}
          chosen={group.freeItemIds}
          onChange={(ids) => setGroup('freeItemIds', ids)}
        />
      </FieldGroup>
    </EntryDialog>
  );
}

type Benefit = Promotion['benefit'];

export function PromotionDialog(props: EditorProps<Promotion>) {
  const [promotion, setPromotion] = createStore<Promotion>(
    copyOf(
      props.entry ?? {
        id: 'new',
        name: '',
        active: true,
        itemId: props.catalog.items[0]?.id ?? '',
        benefit: { kind: 'percent', percent: 10 },
        note: '',
      }
    )
  );
  const item = () =>
    props.catalog.items.find((entry) => entry.id === promotion.itemId);
  const edited = (): Promotion => ({
    ...copyOf(promotion),
    name: promotion.name.trim(),
    id: props.entry?.id ?? newEntryId(promotion.name, props.catalog.promotions),
  });
  const next = () => withEntry(props.catalog, 'promotions', edited());
  const canSave = () => catalogSchema.safeParse(next()).success;

  // Replace the whole benefit: a store merge would keep the old kind's fields.
  const setBenefit = (benefit: Benefit) =>
    setPromotion(
      produce((draft) => {
        draft.benefit = benefit;
      })
    );
  const chooseBenefit = (kind: Benefit['kind']) => {
    const extraId = item()?.extras[0]?.id;
    if (kind === 'free_extra' && extraId) setBenefit({ kind, extraId });
    if (kind === 'free_units') setBenefit({ kind, quantity: 1 });
    if (kind === 'percent') setBenefit({ kind, percent: 10 });
  };
  const chooseItem = (itemId: string) => {
    setPromotion('itemId', itemId);
    // The extra belonged to the item chosen before.
    if (promotion.benefit.kind === 'free_extra') chooseBenefit('percent');
  };
  const benefitAs = <K extends Benefit['kind']>(kind: K) => {
    const { benefit } = promotion;
    return benefit.kind === kind
      ? (benefit as Extract<Benefit, { kind: K }>)
      : undefined;
  };

  return (
    <EntryDialog
      title={props.entry?.name ?? t('workspaceSales.createPromotion')}
      canSave={canSave()}
      saving={props.saving}
      onSave={() =>
        props.onSave(
          next(),
          t('workspaceSales.catalogSaved', { name: edited().name })
        )
      }
      onClose={props.onClose}
      removal={removalOf(props, 'promotions')}
      example={
        canSave()
          ? {
              subject: `${1 + freeUnits(promotion)} × ${item()?.name ?? ''}`,
              price: promotionExample(props.catalog, edited()),
              comparison: 'list',
            }
          : undefined
      }
    >
      <Field label={t('workspaceSales.name')}>
        <Input
          required
          maxlength={120}
          value={promotion.name}
          onInput={(event) => setPromotion('name', event.currentTarget.value)}
        />
      </Field>
      <FieldGroup label={t('workspaceSales.promotionItem')}>
        <SettingsSelect
          label={t('workspaceSales.promotionItem')}
          options={props.catalog.items}
          value={promotion.itemId}
          onChange={chooseItem}
        />
      </FieldGroup>
      <FieldGroup label={t('workspaceSales.benefit')}>
        <Tabs
          aria-label={t('workspaceSales.benefit')}
          size="sm"
          wrap
          options={[
            { value: 'percent', label: t('workspaceSales.benefitPercent') },
            {
              value: 'free_units',
              label: t('workspaceSales.benefitFreeUnits'),
            },
            ...(item()?.extras.length
              ? [
                  {
                    value: 'free_extra' as const,
                    label: t('workspaceSales.benefitFreeExtra'),
                  },
                ]
              : []),
          ]}
          value={promotion.benefit.kind}
          onChange={chooseBenefit}
        />
      </FieldGroup>
      <Switch>
        <Match when={benefitAs('percent')}>
          {(benefit) => (
            <FieldGroup label={t('workspaceSales.benefitPercentValue')}>
              <WholeNumberInput
                label={t('workspaceSales.benefitPercentValue')}
                value={benefit().percent}
                unit="%"
                max={100}
                onChange={(percent) => setBenefit({ kind: 'percent', percent })}
              />
            </FieldGroup>
          )}
        </Match>
        <Match when={benefitAs('free_units')}>
          {(benefit) => (
            <FieldGroup label={t('workspaceSales.benefitQuantity')}>
              <WholeNumberInput
                label={t('workspaceSales.benefitQuantity')}
                value={benefit().quantity}
                max={99}
                onChange={(quantity) =>
                  setBenefit({ kind: 'free_units', quantity })
                }
              />
            </FieldGroup>
          )}
        </Match>
        <Match when={benefitAs('free_extra')}>
          {(benefit) => (
            <FieldGroup label={t('workspaceSales.benefitExtra')}>
              <SettingsSelect
                label={t('workspaceSales.benefitExtra')}
                options={item()?.extras ?? []}
                value={benefit().extraId}
                onChange={(extraId) =>
                  setBenefit({ kind: 'free_extra', extraId })
                }
              />
            </FieldGroup>
          )}
        </Match>
      </Switch>
      <Field label={t('workspaceSales.note')}>
        <Input
          maxlength={300}
          value={promotion.note}
          onInput={(event) => setPromotion('note', event.currentTarget.value)}
        />
      </Field>
    </EntryDialog>
  );
}

export function BundleDialog(props: EditorProps<Bundle>) {
  const [bundle, setBundle] = createStore<Bundle>(
    copyOf(
      props.entry ?? {
        id: 'new',
        name: '',
        active: true,
        itemIds: [],
        price: 0,
      }
    )
  );
  const edited = (): Bundle => ({
    ...copyOf(bundle),
    name: bundle.name.trim(),
    id: props.entry?.id ?? newEntryId(bundle.name, props.catalog.bundles),
  });
  const next = () => withEntry(props.catalog, 'bundles', edited());
  const canSave = () => catalogSchema.safeParse(next()).success;
  // The bundle price is paid once, so only items paid once can be in one.
  const choices = () =>
    props.catalog.items.filter((item) => item.billing === 'once');

  return (
    <EntryDialog
      title={props.entry?.name ?? t('workspaceSales.createBundle')}
      canSave={canSave()}
      saving={props.saving}
      onSave={() =>
        props.onSave(
          next(),
          t('workspaceSales.catalogSaved', { name: edited().name })
        )
      }
      onClose={props.onClose}
      removal={removalOf(props, 'bundles')}
      example={
        canSave()
          ? {
              subject: edited().name,
              price: {
                firstYear: bundle.price,
                comparedWith: separatePrice(props.catalog, bundle.itemIds).once,
              },
              comparison: 'list',
            }
          : undefined
      }
    >
      <Field label={t('workspaceSales.name')}>
        <Input
          required
          maxlength={120}
          value={bundle.name}
          onInput={(event) => setBundle('name', event.currentTarget.value)}
        />
      </Field>
      <FieldGroup label={t('workspaceSales.bundlePrice')}>
        <PriceInput
          label={t('workspaceSales.bundlePrice')}
          value={bundle.price}
          onChange={(cents) => setBundle('price', cents ?? 0)}
        />
      </FieldGroup>
      <FieldGroup
        label={t('workspaceSales.bundleItems')}
        hint={t('workspaceSales.bundleItemsHint')}
      >
        <Show when={choices().length > 0}>
          <EntryChoices
            entries={choices()}
            chosen={bundle.itemIds}
            onChange={(ids) => setBundle('itemIds', ids)}
          />
        </Show>
      </FieldGroup>
    </EntryDialog>
  );
}
