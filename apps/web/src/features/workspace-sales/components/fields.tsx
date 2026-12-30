import { formatLocale } from '@app/lib/i18n';
import { I18nProvider } from '@kobalte/core/i18n';
import { Checkbox, NumberUnitInput } from '@ui';
import {
  createSignal,
  createUniqueId,
  For,
  type JSX,
  onMount,
  type ParentProps,
  Show,
} from 'solid-js';

type FieldProps = ParentProps<{ label: string; hint?: JSX.Element }>;

/** A labelled input. */
export function Field(props: FieldProps) {
  return (
    <label class="grid min-w-0 content-start gap-1.5 text-sm">
      {props.label}
      {props.children}
      <Show when={props.hint}>
        <span class="text-xs text-ink-muted">{props.hint}</span>
      </Show>
    </label>
  );
}

/**
 * A labelled group of controls. Not a `label`: pressing its text would press
 * the group's first button.
 */
export function FieldGroup(props: FieldProps) {
  const labelId = createUniqueId();
  return (
    <div
      role="group"
      aria-labelledby={labelId}
      class="grid min-w-0 content-start justify-items-start gap-1.5 text-sm"
    >
      <span id={labelId}>{props.label}</span>
      {props.children}
      <Show when={props.hint}>
        <span class="text-xs text-ink-muted">{props.hint}</span>
      </Show>
    </div>
  );
}

/** A number someone types, in their own notation. Null while it is empty. */
export function NumberInput(props: {
  label: string;
  value: number | null;
  onChange: (value: number | null) => void;
  unit?: string;
  min: number;
  max: number;
  maxDecimals: number;
  isDisabled?: boolean;
  /** Take the focus when it appears, with the value selected. */
  isFocused?: boolean;
}) {
  let input: HTMLInputElement | undefined;
  onMount(() => {
    if (!props.isFocused) return;
    input?.focus();
    input?.select();
  });
  // The field owns its text, so a value that arrives while someone types,
  // such as "4," on the way to "4,50", never rewrites what they typed.
  const [text, setText] = createSignal(
    props.value === null
      ? ''
      : new Intl.NumberFormat(formatLocale(), {
          maximumFractionDigits: props.maxDecimals,
        }).format(props.value)
  );
  return (
    <I18nProvider locale={formatLocale()}>
      <NumberUnitInput
        value={text()}
        onChange={setText}
        onRawValueChange={(value) =>
          props.onChange(Number.isFinite(value) ? value : null)
        }
        minValue={props.min}
        maxValue={props.max}
        disabled={props.isDisabled}
        formatOptions={{ maximumFractionDigits: props.maxDecimals }}
      >
        <NumberUnitInput.Frame size="md">
          <NumberUnitInput.Input
            ref={input}
            aria-label={props.label}
            class="w-[10ch] text-right"
          />
          <Show when={props.unit}>
            {/* As wide for % as for €, so switching moves nothing. */}
            <NumberUnitInput.Unit class="min-w-8">
              {props.unit}
            </NumberUnitInput.Unit>
          </Show>
        </NumberUnitInput.Frame>
      </NumberUnitInput>
    </I18nProvider>
  );
}

const highestEuros = 1_000_000;

/** An amount typed in euros and kept in cents. Null while it is empty. */
export function PriceInput(props: {
  label: string;
  value: number | null;
  onChange: (cents: number | null) => void;
  isDisabled?: boolean;
  isFocused?: boolean;
}) {
  return (
    <NumberInput
      label={props.label}
      value={props.value === null ? null : props.value / 100}
      onChange={(euros) =>
        props.onChange(euros === null ? null : Math.round(euros * 100))
      }
      unit="€"
      min={0}
      max={highestEuros}
      maxDecimals={2}
      isDisabled={props.isDisabled}
      isFocused={props.isFocused}
    />
  );
}

export function WholeNumberInput(props: {
  label: string;
  value: number;
  onChange: (value: number) => void;
  unit?: string;
  max: number;
}) {
  return (
    <NumberInput
      label={props.label}
      value={props.value}
      onChange={(value) => value !== null && props.onChange(value)}
      unit={props.unit}
      min={1}
      max={props.max}
      maxDecimals={0}
    />
  );
}

export function CheckboxRow(props: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <Checkbox checked={props.checked} onChange={props.onChange} class="text-sm">
      <Checkbox.Control />
      <Checkbox.Label>{props.label}</Checkbox.Label>
    </Checkbox>
  );
}

/** Any number of entries picked from a list, by id. */
export function EntryChoices(props: {
  entries: { id: string; name: string }[];
  chosen: string[];
  onChange: (ids: string[]) => void;
}) {
  const toggle = (id: string, isChosen: boolean) =>
    props.onChange(
      isChosen
        ? [...props.chosen, id]
        : props.chosen.filter((existing) => existing !== id)
    );
  return (
    <div class="grid w-full grid-cols-2 gap-x-4 gap-y-2 mobile:grid-cols-1">
      <For each={props.entries}>
        {(entry) => (
          <CheckboxRow
            label={entry.name}
            checked={props.chosen.includes(entry.id)}
            onChange={(isChosen) => toggle(entry.id, isChosen)}
          />
        )}
      </For>
    </div>
  );
}
