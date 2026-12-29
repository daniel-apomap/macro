import { t } from '@app/lib/i18n';
import { Input } from '@ui';
import { For } from 'solid-js';
import type { Recipient } from '../core/quote';
import { Field } from './fields';

const whole = 'col-span-2';
/** Half a row where there is room for it. */
const roomy = 'col-span-2 @[420px]:col-span-1';
const half = 'col-span-1';

const lines = [
  { key: 'contact', label: 'sales.contact', width: roomy },
  { key: 'email', label: 'sales.email', width: roomy },
  { key: 'street', label: 'sales.street', width: whole },
  { key: 'postalCode', label: 'sales.postalCode', width: half },
  { key: 'city', label: 'sales.city', width: half },
] as const;

/** Who a quote or parcel goes to. The CRM keeps no address, so it is here. */
export function RecipientFields(props: {
  recipient: Recipient;
  onChange: (recipient: Recipient) => void;
}) {
  return (
    <div class="@container">
      <div class="grid grid-cols-2 gap-3">
        <For each={lines}>
          {(line) => (
            <div class={line.width}>
              <Field label={t(line.label)}>
                <Input
                  type={line.key === 'email' ? 'email' : 'text'}
                  autocomplete="off"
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
    </div>
  );
}
