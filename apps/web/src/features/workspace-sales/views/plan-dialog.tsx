import { t } from '@app/lib/i18n';
import { Input } from '@ui';
import { createSignal, Show } from 'solid-js';
import { createStore } from 'solid-js/store';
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
  newEntryId,
  planExample,
  withEntry,
  withoutEntry,
  withPlanFrom,
} from '../core/catalog-edit';
import { dayAfter, formatDay, today } from '../core/format';
import { catalogSchema, type Plan } from '../core/pricing';
import { copyOf, type EditorProps } from './editor';

const newPlan: Plan = {
  id: 'new',
  name: '',
  active: true,
  description: '',
  monthlyPrice: null,
  yearlyPrice: null,
  perSite: false,
  includedItemIds: [],
  usage: null,
};

export function PlanDialog(props: EditorProps<Plan>) {
  const saved = props.entry;
  const [plan, setPlan] = createStore<Plan>(copyOf(saved ?? newPlan));
  const [startDate, setStartDate] = createSignal<string | null>(null);

  const edited = (): Plan => ({
    ...copyOf(plan),
    name: plan.name.trim(),
    id: saved?.id ?? newEntryId(plan.name, props.catalog.plans),
  });
  const next = () => {
    const date = startDate();
    return date === null
      ? withEntry(props.catalog, 'plans', edited())
      : withPlanFrom(props.catalog, edited(), date, () => crypto.randomUUID());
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

  const example = () => {
    if (!canSave()) return undefined;
    const { name, usage } = edited();
    return {
      subject: usage ? t('workspaceSales.exampleUsage', { name }) : name,
      price: planExample(props.catalog, edited()),
      comparison: 'before' as const,
    };
  };
  const removal = () => {
    if (!saved) return undefined;
    return {
      usedBy: entriesUsing(props.catalog, 'plans', saved.id),
      onDelete: () =>
        props.onSave(
          withoutEntry(props.catalog, 'plans', saved.id),
          t('workspaceSales.catalogDeleted', { name: saved.name })
        ),
    };
  };

  return (
    <EntryDialog
      title={saved?.name ?? t('workspaceSales.createPlan')}
      canSave={canSave()}
      saving={props.saving}
      onSave={save}
      onClose={props.onClose}
      removal={removal()}
      example={example()}
    >
      <Field label={t('workspaceSales.name')}>
        <Input
          required
          maxlength={120}
          value={plan.name}
          onInput={(event) => setPlan('name', event.currentTarget.value)}
        />
      </Field>
      <Field label={t('workspaceSales.description')}>
        <Input
          maxlength={300}
          value={plan.description}
          onInput={(event) => setPlan('description', event.currentTarget.value)}
        />
      </Field>
      <div class="grid grid-cols-2 gap-4 mobile:grid-cols-1">
        <FieldGroup
          label={t('workspaceSales.monthlyPrice')}
          hint={t('workspaceSales.monthlyPriceHint')}
        >
          <PriceInput
            label={t('workspaceSales.monthlyPrice')}
            value={plan.monthlyPrice}
            onChange={(cents) => setPlan('monthlyPrice', cents)}
          />
        </FieldGroup>
        <FieldGroup
          label={t('workspaceSales.yearlyPrice')}
          hint={t('workspaceSales.yearlyPriceHint')}
        >
          <PriceInput
            label={t('workspaceSales.yearlyPrice')}
            value={plan.yearlyPrice}
            onChange={(cents) => setPlan('yearlyPrice', cents)}
          />
        </FieldGroup>
      </div>
      <CheckboxRow
        label={t('workspaceSales.perSite')}
        checked={plan.perSite}
        onChange={(perSite) => setPlan('perSite', perSite)}
      />
      <CheckboxRow
        label={t('workspaceSales.usage')}
        checked={plan.usage !== null}
        onChange={(isCharged) =>
          setPlan('usage', isCharged ? { name: '', price: 0 } : null)
        }
      />
      <Show when={plan.usage}>
        {(usage) => (
          <div class="grid grid-cols-2 gap-4 mobile:grid-cols-1">
            <Field label={t('workspaceSales.usageName')}>
              <Input
                required
                maxlength={120}
                value={usage().name}
                onInput={(event) =>
                  setPlan('usage', { name: event.currentTarget.value })
                }
              />
            </Field>
            <FieldGroup label={t('workspaceSales.usagePrice')}>
              <PriceInput
                label={t('workspaceSales.usagePrice')}
                value={usage().price}
                onChange={(cents) => setPlan('usage', { price: cents ?? 0 })}
              />
            </FieldGroup>
          </div>
        )}
      </Show>
      <FieldGroup label={t('workspaceSales.includedModules')}>
        <EntryChoices
          entries={props.catalog.items.filter((item) => item.kind === 'module')}
          chosen={plan.includedItemIds}
          onChange={(ids) => setPlan('includedItemIds', ids)}
        />
      </FieldGroup>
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
