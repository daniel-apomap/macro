import { t } from '@app/lib/i18n';
import { Input, NumberUnitInput, Tabs } from '@ui';
import { createSignal, Show } from 'solid-js';
import type { Discount } from '../core/pricing';
import { Field, FieldGroup, PriceInput } from './fields';

/** A reduction in percent or euros. Zero means there is none. */
function DiscountField(props: {
  label: string;
  discount: Discount | null;
  disabled: boolean;
  onChange: (discount: Discount | null) => void;
}) {
  const [kind, setKind] = createSignal<Discount['kind']>(
    props.discount?.kind ?? 'percent'
  );
  const percent = () =>
    props.discount?.kind === 'percent' ? props.discount.percent : 0;
  const amount = () =>
    props.discount?.kind === 'amount' ? props.discount.amount : 0;
  return (
    <FieldGroup label={props.label}>
      <div class="flex items-center gap-2">
        <Show
          when={kind() === 'percent'}
          fallback={
            <PriceInput
              label={props.label}
              value={amount()}
              onChange={(next) => {
                if ((next ?? 0) !== amount())
                  props.onChange(
                    next ? { kind: 'amount', amount: next } : null
                  );
              }}
            />
          }
        >
          <NumberUnitInput
            rawValue={percent()}
            onRawValueChange={(next) => {
              if (!Number.isFinite(next) || next === percent()) return;
              props.onChange(
                next > 0 ? { kind: 'percent', percent: next } : null
              );
            }}
            minValue={0}
            maxValue={100}
            formatOptions={{ maximumFractionDigits: 1 }}
            disabled={props.disabled}
          >
            <NumberUnitInput.Frame size="md">
              <NumberUnitInput.Input
                aria-label={props.label}
                class="w-[7ch] text-right"
              />
              <NumberUnitInput.Unit>%</NumberUnitInput.Unit>
            </NumberUnitInput.Frame>
          </NumberUnitInput>
        </Show>
        <Tabs
          aria-label={t('sales.discountUnit', { name: props.label })}
          size="sm"
          disabled={props.disabled}
          options={[
            { value: 'percent', label: '%' },
            { value: 'amount', label: '€' },
          ]}
          value={kind()}
          onChange={(next) => {
            setKind(next);
            if (props.discount) props.onChange(null);
          }}
        />
      </div>
    </FieldGroup>
  );
}

export function DiscountFields(props: {
  recurring: Discount | null;
  once: Discount | null;
  reason: string;
  disabled: boolean;
  onRecurring: (discount: Discount | null) => void;
  onOnce: (discount: Discount | null) => void;
  onReason: (reason: string) => void;
}) {
  return (
    <div class="grid gap-3">
      <div class="flex flex-wrap gap-x-8 gap-y-3">
        <DiscountField
          label={t('sales.discountRecurring')}
          discount={props.recurring}
          disabled={props.disabled}
          onChange={props.onRecurring}
        />
        <DiscountField
          label={t('sales.discountOnce')}
          discount={props.once}
          disabled={props.disabled}
          onChange={props.onOnce}
        />
      </div>
      <Field label={t('sales.discountReason')}>
        <Input
          maxlength={200}
          disabled={props.disabled}
          placeholder={t('sales.discountReasonPlaceholder')}
          value={props.reason}
          onInput={(event) => props.onReason(event.currentTarget.value)}
        />
      </Field>
    </div>
  );
}
