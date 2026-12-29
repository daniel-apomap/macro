import { t } from '@app/lib/i18n';
import { createUniqueId, For, Show } from 'solid-js';
import { formatCents } from '../core/format';
import type { Catalog, Plan, Selection } from '../core/pricing';

/** The plans as cards, with the price this customer would pay. */
export function PlanChoices(props: {
  catalog: Catalog;
  selection: Selection;
  onChoose: (planId: string | null) => void;
}) {
  const name = createUniqueId();
  const shown = () =>
    props.catalog.plans.filter(
      (plan) => plan.active || plan.id === props.selection.planId
    );
  const priceOf = (plan: Plan) => {
    const group = props.catalog.groups.find(
      (entry) => entry.active && entry.id === props.selection.groupId
    );
    const agreed = group?.planPrices[plan.id];
    const listed =
      props.selection.billing === 'year'
        ? (plan.yearlyPrice ?? plan.monthlyPrice)
        : (plan.monthlyPrice ?? plan.yearlyPrice);
    return formatCents(agreed ?? listed ?? 0);
  };
  return (
    <fieldset class="grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-2">
      <legend class="sr-only">{t('sales.plan')}</legend>
      <For each={shown()}>
        {(plan) => (
          <PlanCard
            group={name}
            title={plan.name}
            detail={plan.description.split('. ')[0] ?? ''}
            price={
              plan.perSite
                ? t('sales.perMonthSite', { price: priceOf(plan) })
                : t('sales.perMonth', { price: priceOf(plan) })
            }
            isChosen={props.selection.planId === plan.id}
            onChoose={() => props.onChoose(plan.id)}
          />
        )}
      </For>
      <PlanCard
        group={name}
        title={t('sales.noPlan')}
        detail={t('sales.noPlanDetail')}
        isChosen={props.selection.planId === null}
        onChoose={() => props.onChoose(null)}
      />
    </fieldset>
  );
}

function PlanCard(props: {
  /** The radio group's name. */
  group: string;
  title: string;
  detail: string;
  price?: string;
  isChosen: boolean;
  onChoose: () => void;
}) {
  return (
    <label class="flex flex-col gap-1 rounded-xl border border-edge-muted p-3 text-sm transition-colors hover:bg-hover has-checked:border-accent has-checked:bg-accent/6 keyboard:has-focus-visible:ring-2 keyboard:has-focus-visible:ring-accent">
      <input
        type="radio"
        name={props.group}
        class="sr-only"
        checked={props.isChosen}
        onChange={() => props.onChoose()}
      />
      <span class="font-medium">{props.title}</span>
      <span class="line-clamp-2 text-xs text-ink/60">{props.detail}</span>
      <Show when={props.price}>
        <span class="mt-auto pt-1 font-medium tabular-nums">{props.price}</span>
      </Show>
    </label>
  );
}
