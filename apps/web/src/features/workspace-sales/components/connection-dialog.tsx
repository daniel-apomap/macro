import { t } from '@app/lib/i18n';
import { Input } from '@ui';
import { For } from 'solid-js';
import { createStore, unwrap } from 'solid-js/store';
import { DialogFrame } from './dialog-frame';
import { Field } from './fields';

export type CredentialField = {
  key: string;
  label: string;
  hint?: string;
  /** Shown while someone types; everything else is hidden like a password. */
  isVisible?: boolean;
};

/** Asks for a service's credentials, which are stored but never shown again. */
export function ConnectionDialog(props: {
  name: string;
  detail: string;
  fields: CredentialField[];
  isPending: boolean;
  onConnect: (credentials: Record<string, string>) => void;
  onClose: () => void;
}) {
  const [values, setValues] = createStore<Record<string, string>>({});
  return (
    <DialogFrame
      title={t('salesSetup.connectTo', { name: props.name })}
      detail={props.detail}
      submitLabel={t('salesSetup.connect')}
      canSubmit={props.fields.every(({ key }) => values[key]?.trim())}
      isPending={props.isPending}
      onSubmit={() => props.onConnect({ ...unwrap(values) })}
      onClose={props.onClose}
    >
      <For each={props.fields}>
        {(field) => (
          <Field label={field.label} hint={field.hint}>
            <Input
              class="ph-no-capture"
              type={field.isVisible ? 'text' : 'password'}
              // A password manager would offer the person's own passwords.
              autocomplete={field.isVisible ? 'off' : 'new-password'}
              maxlength={500}
              value={values[field.key] ?? ''}
              onInput={(event) =>
                setValues(field.key, event.currentTarget.value)
              }
            />
          </Field>
        )}
      </For>
    </DialogFrame>
  );
}
