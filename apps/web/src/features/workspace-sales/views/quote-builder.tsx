import { t } from '@app/lib/i18n';
import LightbulbIcon from '@icon/system/regular/lightbulb.svg';
import WarningIcon from '@icon/system/regular/warning-circle.svg';
import XIcon from '@icon/system/regular/x.svg';
import { Button, DatePicker, NumberUnitInput, Tabs, TextField } from '@ui';
import { createSignal, For, type JSX, Show } from 'solid-js';
import { ChosenItem } from '../components/chosen-item';
import { DiscountFields } from '../components/discount-fields';
import { FieldGroup } from '../components/fields';
import { ItemAdder } from '../components/item-adder';
import { PlanChoices } from '../components/plan-choices';
import { QuantityInput } from '../components/quantity-input';
import { RecipientFields } from '../components/recipient-fields';
import { formatCents } from '../core/format';
import type { Catalog, Price, Selection } from '../core/pricing';
import type { QuoteDraft } from '../core/quote';
import { type QuoteHint, quoteHints } from '../core/quote-hints';
import { withItems } from '../core/typed-items';

function Block(props: {
  title: string;
  action?: JSX.Element;
  children: JSX.Element;
}) {
  return (
    <section class="grid gap-3">
      <header class="flex min-h-8 items-center justify-between gap-3">
        <h2 class="text-sm font-medium">{props.title}</h2>
        {props.action}
      </header>
      {props.children}
    </section>
  );
}

function hintText(hint: QuoteHint): string {
  const saves = formatCents(hint.saves ?? 0);
  switch (hint.kind) {
    case 'yearly':
      return t('sales.hintYearly', { saves });
    case 'bundle':
      return t('sales.hintBundle', { saves });
    default:
      return t('sales.hintRequires', {
        name: hint.name ?? '',
        other: hint.otherName ?? '',
      });
  }
}

/** A choice that is on or off, such as a promotion. */
function Choice(props: {
  label: string;
  title?: string;
  isChosen: boolean;
  isDisabled?: boolean;
  onChange: (isChosen: boolean) => void;
}) {
  return (
    <Button
      size="sm"
      variant={props.isChosen ? 'primary' : 'secondary'}
      aria-pressed={props.isChosen}
      disabled={props.isDisabled}
      tooltip={props.title || undefined}
      onClick={() => props.onChange(!props.isChosen)}
    >
      {props.label}
    </Button>
  );
}

/** Everything that can still change while a quote is a draft. */
export function QuoteBuilder(props: {
  draft: QuoteDraft;
  catalog: Catalog;
  price: Price;
  today: string;
  canDiscount: boolean;
  onChange: (change: Partial<QuoteDraft>) => void;
}) {
  const selection = () => props.draft.selection;
  const select = (change: Partial<Selection>) =>
    props.onChange({ selection: { ...selection(), ...change } });
  const plan = () =>
    props.catalog.plans.find((entry) => entry.id === selection().planId);
  const item = (id: string) =>
    props.catalog.items.find((entry) => entry.id === id);

  const hasBothPrices = () =>
    plan()?.monthlyPrice != null && plan()?.yearlyPrice != null;
  const groups = () => props.catalog.groups.filter((group) => group.active);
  const promotions = () =>
    props.catalog.promotions.filter(
      (promotion) =>
        promotion.active &&
        selection().items.some((entry) => entry.itemId === promotion.itemId)
    );
  const bundle = () => props.price.lines.find((line) => line.kind === 'bundle');
  const hints = () => quoteHints(selection(), props.catalog);
  const [showsDiscount, setShowsDiscount] = createSignal(
    selection().recurringDiscount !== null || selection().onceDiscount !== null
  );

  const choosePlan = (planId: string | null) => {
    const next = props.catalog.plans.find((entry) => entry.id === planId);
    const isAgreed = groups().some(
      (group) =>
        group.id === selection().groupId && next && next.id in group.planPrices
    );
    select({
      planId,
      // A group's terms end where it has no price for the plan.
      groupId: isAgreed ? selection().groupId : null,
      usage: next?.usage ? selection().usage || 1000 : 0,
    });
  };
  const changeItem = (
    itemId: string,
    change: Partial<Selection['items'][number]>
  ) =>
    select({
      items: selection().items.map((entry) =>
        entry.itemId === itemId ? { ...entry, ...change } : entry
      ),
    });

  return (
    <div class="grid gap-8">
      <Block
        title={t('sales.plan')}
        action={
          <Show when={hasBothPrices()}>
            <Tabs
              aria-label={t('sales.payment')}
              size="sm"
              // A group's prices are always paid yearly.
              disabled={selection().groupId !== null}
              options={[
                { value: 'year', label: t('sales.paidYearly') },
                { value: 'month', label: t('sales.paidMonthly') },
              ]}
              value={props.price.billing}
              onChange={(billing) => select({ billing })}
            />
          </Show>
        }
      >
        <PlanChoices
          catalog={props.catalog}
          selection={selection()}
          onChoose={choosePlan}
        />
        <Show when={plan()?.perSite}>
          <FieldGroup label={t('sales.sites')}>
            <QuantityInput
              label={t('sales.sites')}
              value={selection().sites}
              max={9999}
              onChange={(sites) => select({ sites })}
            />
          </FieldGroup>
        </Show>
        <Show when={plan()?.usage}>
          {(usage) => (
            <FieldGroup label={t('sales.usage', { name: usage().name })}>
              <NumberUnitInput
                rawValue={selection().usage}
                onRawValueChange={(count) => {
                  if (Number.isInteger(count) && count !== selection().usage)
                    select({ usage: count });
                }}
                minValue={0}
                maxValue={100_000_000}
                step={100}
              >
                <NumberUnitInput.Frame size="md">
                  <NumberUnitInput.Input
                    aria-label={t('sales.usage', { name: usage().name })}
                    class="w-[12ch] text-right"
                  />
                </NumberUnitInput.Frame>
              </NumberUnitInput>
            </FieldGroup>
          )}
        </Show>
        <Show when={groups().length > 0 && plan()?.yearlyPrice != null}>
          <div class="flex flex-wrap items-center gap-2">
            <span class="text-sm text-ink/60">{t('sales.group')}</span>
            <For each={groups()}>
              {(group) => (
                <Choice
                  label={group.name}
                  isChosen={selection().groupId === group.id}
                  isDisabled={!((selection().planId ?? '') in group.planPrices)}
                  onChange={(isChosen) =>
                    select({ groupId: isChosen ? group.id : null })
                  }
                />
              )}
            </For>
          </div>
        </Show>
      </Block>

      <Block title={t('sales.items')}>
        <ItemAdder
          catalog={props.catalog}
          plan={plan()}
          onAdd={(items) =>
            props.onChange({
              selection: withItems(selection(), items, props.catalog),
            })
          }
        />
        <div>
          <For each={selection().items}>
            {(chosen) => (
              <Show when={item(chosen.itemId)}>
                {(entry) => (
                  <ChosenItem
                    chosen={chosen}
                    item={entry()}
                    price={props.price}
                    isIncluded={
                      plan()?.includedItemIds.includes(chosen.itemId) ?? false
                    }
                    onChange={(change) => changeItem(chosen.itemId, change)}
                    onRemove={() =>
                      select({
                        items: selection().items.filter(
                          (other) => other.itemId !== chosen.itemId
                        ),
                      })
                    }
                  />
                )}
              </Show>
            )}
          </For>
          <Show when={bundle()}>
            {(line) => (
              <div class="flex items-center gap-3 border-b border-edge-divider py-3">
                <span class="flex-1">
                  {t('sales.bundlePrice', { name: line().name })}
                </span>
                <span class="w-24 text-right tabular-nums">
                  {formatCents(line().amount)}
                </span>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={t('sales.splitBundle')}
                  tooltip={t('sales.splitBundle')}
                  onClick={() => select({ useBundles: false })}
                >
                  <XIcon class="size-3.5" />
                </Button>
              </div>
            )}
          </Show>
        </div>
        <For each={hints()}>
          {(hint) => (
            <div class="flex items-center gap-3 rounded-xl bg-ink/4 px-3 py-2 text-sm">
              <Show
                when={hint.kind === 'requires'}
                fallback={<LightbulbIcon class="size-4 shrink-0 text-accent" />}
              >
                <WarningIcon class="size-4 shrink-0 text-warning" />
              </Show>
              <span class="min-w-0 flex-1">{hintText(hint)}</span>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => props.onChange({ selection: hint.apply })}
              >
                {hint.kind === 'requires' ? t('sales.add') : t('sales.apply')}
              </Button>
            </div>
          )}
        </For>
      </Block>

      <Show when={promotions().length > 0}>
        <Block title={t('sales.promotions')}>
          <div class="flex flex-wrap gap-2">
            <For each={promotions()}>
              {(promotion) => (
                <Choice
                  label={promotion.name}
                  title={promotion.note}
                  isChosen={selection().promotionIds.includes(promotion.id)}
                  onChange={(isChosen) => {
                    // One promotion an item, as the price calculates it.
                    const others = selection().promotionIds.filter(
                      (id) =>
                        props.catalog.promotions.find(
                          (entry) => entry.id === id
                        )?.itemId !== promotion.itemId
                    );
                    select({
                      promotionIds: isChosen
                        ? [...others, promotion.id]
                        : others,
                    });
                  }}
                />
              )}
            </For>
          </div>
        </Block>
      </Show>

      <Block title={t('sales.customer')}>
        <RecipientFields
          recipient={props.draft.recipient}
          onChange={(recipient) => props.onChange({ recipient })}
        />
      </Block>

      <Block title={t('sales.finish')}>
        <FieldGroup label={t('sales.validUntil')}>
          <DatePicker
            aria-label={t('sales.validUntil')}
            value={props.draft.validUntil}
            min={props.today}
            required
            onChange={(validUntil) =>
              validUntil && props.onChange({ validUntil })
            }
          />
        </FieldGroup>
        <TextField
          value={props.draft.note}
          onChange={(note) => props.onChange({ note })}
        >
          <TextField.Label class="text-sm font-normal">
            {t('sales.note')}
          </TextField.Label>
          <TextField.TextArea
            autoResize
            maxlength={2000}
            placeholder={t('sales.notePlaceholder')}
          />
        </TextField>
        <Show
          when={showsDiscount()}
          fallback={
            <Button
              variant="secondary"
              size="sm"
              class="justify-self-start"
              disabled={!props.canDiscount}
              tooltip={
                props.canDiscount ? undefined : t('sales.noDiscountPermission')
              }
              onClick={() => setShowsDiscount(true)}
            >
              {t('sales.addDiscount')}
            </Button>
          }
        >
          <DiscountFields
            recurring={selection().recurringDiscount}
            once={selection().onceDiscount}
            reason={props.draft.discountReason}
            disabled={!props.canDiscount}
            onRecurring={(recurringDiscount) => select({ recurringDiscount })}
            onOnce={(onceDiscount) => select({ onceDiscount })}
            onReason={(discountReason) => props.onChange({ discountReason })}
          />
        </Show>
      </Block>
    </div>
  );
}
