import { t } from '@app/lib/i18n';
import { NumberUnitInput } from '@ui';

/** A count with buttons for one less and one more. */
export function QuantityInput(props: {
  label: string;
  value: number;
  min?: number;
  max: number;
  onChange: (value: number) => void;
}) {
  return (
    <NumberUnitInput
      class="gap-0.5"
      rawValue={props.value}
      onRawValueChange={(value) => {
        // Empty while someone types; the last whole number stays until then.
        if (Number.isInteger(value) && value !== props.value)
          props.onChange(value);
      }}
      minValue={props.min ?? 1}
      maxValue={props.max}
      formatOptions={{ maximumFractionDigits: 0 }}
    >
      <NumberUnitInput.Controls align="inline-start">
        <NumberUnitInput.DecrementTrigger
          size="icon-sm"
          variant="ghost"
          aria-label={t('sales.fewer', { name: props.label })}
          tooltip={undefined}
        />
      </NumberUnitInput.Controls>
      <NumberUnitInput.Frame size="md" variant="value">
        <NumberUnitInput.Input
          aria-label={props.label}
          class="w-[7ch] px-1 text-center tabular-nums"
        />
      </NumberUnitInput.Frame>
      <NumberUnitInput.Controls align="inline-end">
        <NumberUnitInput.IncrementTrigger
          size="icon-sm"
          variant="ghost"
          aria-label={t('sales.more', { name: props.label })}
          tooltip={undefined}
        />
      </NumberUnitInput.Controls>
    </NumberUnitInput>
  );
}
