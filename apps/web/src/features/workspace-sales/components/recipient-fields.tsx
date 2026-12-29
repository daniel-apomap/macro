import { t } from '@app/lib/i18n';
import { Input } from '@ui';
import { For } from 'solid-js';
import type { Recipient } from '../core/quote';
import { Field } from './fields';

const lines = [
  { key: 'contact', label: 'sales.contact', wide: false, autocomplete: 'off' },
  { key: 'email', label: 'sales.email', wide: false, autocomplete: 'off' },
  { key: 'street', label: 'sales.street', wide: true, autocomplete: 'off' },
  {
    key: 'postalCode',
    label: 'sales.postalCode',
    wide: false,
    autocomplete: 'off',
  },
  { key: 'city', label: 'sales.city', wide: false, autocomplete: 'off' },
] as const;

/** Who a quote or parcel goes to. The CRM keeps no address, so it is here. */
export function RecipientFields(props: {
  recipient: Recipient;
  onChange: (recipient: Recipient) => void;
}) {
  return (
    <div class="grid grid-cols-2 gap-3 mobile:grid-cols-1">
      <For each={lines}>
        {(line) => (
          <div classList={{ 'col-span-2 mobile:col-span-1': line.wide }}>
            <Field label={t(line.label)}>
              <Input
                type={line.key === 'email' ? 'email' : 'text'}
                autocomplete={line.autocomplete}
                maxlength={200}
                value={props.recipient[line.key]}
                onChange={(event) =>
                  props.onChange({
                    ...props.recipient,
                    [line.key]: event.currentTarget.value.trim(),
                  })
                }
              />
            </Field>
          </div>
        )}
      </For>
    </div>
  );
}
