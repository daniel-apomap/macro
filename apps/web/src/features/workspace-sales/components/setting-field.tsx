import { cn } from '@ui';
import { createEffect, createSignal, on, Show } from 'solid-js';
import type { z } from 'zod';
import { SettingsSelect } from '../../settings/components/settings-select';
import { Field, FieldGroup, NumberInput } from './fields';

/** A text setting. It is kept once someone leaves the field and it is valid. */
export function TextSetting(props: {
  label: string;
  value: string;
  schema: z.ZodType<string>;
  onSave: (value: string) => void;
  hint?: string;
  /** Shown instead of the hint while the text is not valid. */
  wrong?: string;
  type?: 'text' | 'email' | 'url' | 'tel';
  isLong?: boolean;
}) {
  const [text, setText] = createSignal(props.value);
  const [isWrong, setIsWrong] = createSignal(false);
  createEffect(
    on(
      () => props.value,
      (value) => {
        setText(value);
        setIsWrong(false);
      },
      { defer: true }
    )
  );
  const field = () => ({
    class: cn('settings-input w-full', props.isLong && 'min-h-20 py-2'),
    value: text(),
    'aria-invalid': isWrong(),
    autocomplete: 'off',
    onChange: (event: Event & { currentTarget: { value: string } }) => {
      const { value } = event.currentTarget;
      setText(value);
      const parsed = props.schema.safeParse(value);
      setIsWrong(!parsed.success);
      if (parsed.success && parsed.data !== props.value)
        props.onSave(parsed.data);
    },
  });
  return (
    <Field
      label={props.label}
      hint={isWrong() ? (props.wrong ?? props.hint) : props.hint}
    >
      <Show
        when={props.isLong}
        fallback={<input type={props.type ?? 'text'} {...field()} />}
      >
        <textarea rows={3} {...field()} />
      </Show>
    </Field>
  );
}

/** A number setting, kept once someone leaves the field. */
export function NumberSetting(props: {
  label: string;
  value: number;
  schema: z.ZodType<number>;
  onSave: (value: number) => void;
  hint?: string;
  unit?: string;
  min: number;
  max: number;
  maxDecimals?: number;
}) {
  let latest: number | null = props.value;
  return (
    <Field label={props.label} hint={props.hint}>
      <div
        onFocusOut={() => {
          const parsed = props.schema.safeParse(latest);
          if (parsed.success && parsed.data !== props.value)
            props.onSave(parsed.data);
        }}
      >
        <NumberInput
          label={props.label}
          value={props.value}
          onChange={(value) => {
            latest = value;
          }}
          unit={props.unit}
          min={props.min}
          max={props.max}
          maxDecimals={props.maxDecimals ?? 0}
        />
      </div>
    </Field>
  );
}

type Choice<Id extends string> = { id: Id; name: string };

/** A setting with one of a few values. */
export function ChoiceSetting<Id extends string>(props: {
  label: string;
  value: Id;
  options: Choice<Id>[];
  onSave: (value: Id) => void;
  hint?: string;
  isDisabled?: boolean;
}) {
  return (
    <FieldGroup label={props.label} hint={props.hint}>
      <SettingsSelect
        label={props.label}
        options={props.options}
        value={props.value}
        disabled={props.isDisabled}
        onChange={(id) => {
          // The menu also reports its choice whenever its options are renewed.
          if (id === props.value) return;
          const chosen = props.options.find((option) => option.id === id);
          if (chosen) props.onSave(chosen.id);
        }}
      />
    </FieldGroup>
  );
}
