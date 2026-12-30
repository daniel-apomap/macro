import { t } from '@app/lib/i18n';
import { salesUrl } from '@app/lib/service-clients/service-sales/sales';
import { toast } from '@core/component/Toast/Toast';
import { fireAndForget } from '@core/util/fireAndForget';
import { Button, Tabs } from '@ui';
import { createSignal, For, Show } from 'solid-js';
import {
  SettingsCard,
  SettingsRow,
  SettingsSection,
} from '../../settings/primitives';
import {
  ConnectionDialog,
  type CredentialField,
} from '../components/connection-dialog';
import { FieldGroup } from '../components/fields';
import { ChoiceSetting, TextSetting } from '../components/setting-field';
import { StatusText } from '../components/status-text';
import {
  type Settings,
  type SettingsAnswer,
  settingsSchema,
} from '../core/quote';
import { refusalText } from '../core/refusals';
import {
  type SalesProvider,
  useChangeSalesSettings,
  useCheckDhl,
} from '../queries/settings';

const names: Record<SalesProvider, string> = {
  dhl: 'DHL',
  stripe: 'Stripe',
  mollie: 'Mollie',
};

const showFailure = (error: Error) => toast.failure(refusalText(error));

/** The file's content as base64, without the `data:` part. */
async function readBase64(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let text = '';
  for (const byte of bytes) text += String.fromCharCode(byte);
  return btoa(text);
}

export function LogoField(props: { hasLogo: boolean }) {
  const change = useChangeSalesSettings();
  // The address stays the same, so a new image needs a new query.
  const [version, setVersion] = createSignal(0);
  let input: HTMLInputElement | undefined;
  const upload = async (file: File) => {
    const content = await readBase64(file);
    change.mutate(
      { path: 'logo', body: { content } },
      { onSuccess: () => setVersion(Date.now()), onError: showFailure }
    );
  };
  return (
    <FieldGroup label={t('salesSetup.logo')} hint={t('salesSetup.logoHint')}>
      <div class="flex flex-wrap items-center gap-2">
        <Show when={props.hasLogo}>
          <img
            src={salesUrl(`logo?v=${version()}`)}
            alt={t('salesSetup.logo')}
            class="h-10 max-w-40 rounded-lg bg-[#ffffff] object-contain p-1"
          />
        </Show>
        <input
          ref={input}
          type="file"
          accept="image/png,image/jpeg"
          class="hidden"
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            // Choosing the same file again has to count as a change.
            event.currentTarget.value = '';
            if (file) fireAndForget(upload(file), 'sales-setup');
          }}
        />
        <Button
          variant="secondary"
          size="sm"
          loading={change.isPending}
          onClick={() => input?.click()}
        >
          {t('salesSetup.chooseImage')}
        </Button>
        <Show when={props.hasLogo}>
          <Button
            variant="ghost"
            size="sm"
            disabled={change.isPending}
            onClick={() =>
              change.mutate({ path: 'logo' }, { onError: showFailure })
            }
          >
            {t('salesSetup.removeImage')}
          </Button>
        </Show>
      </div>
    </FieldGroup>
  );
}

/** One service: whether it is connected, and its credentials to replace. */
function ConnectionRow(props: {
  provider: SalesProvider;
  label: string;
  detail: string;
  fields: CredentialField[];
  isConnected: boolean;
}) {
  const change = useChangeSalesSettings();
  const [isOpen, setIsOpen] = createSignal(false);
  const path = () => `connections/${props.provider}` as const;
  const name = () => names[props.provider];
  return (
    <>
      <SettingsRow label={props.label} description={props.detail} stackOnNarrow>
        <StatusText tone={props.isConnected ? 'good' : 'neutral'}>
          {props.isConnected
            ? t('salesSetup.connected')
            : t('salesSetup.notConnected')}
        </StatusText>
        <Show when={props.isConnected}>
          <Button
            variant="ghost"
            size="sm"
            disabled={change.isPending}
            onClick={() =>
              change.mutate(
                { path: path() },
                {
                  onSuccess: () =>
                    toast.success(
                      t('salesSetup.connectionRemoved', { name: name() })
                    ),
                  onError: showFailure,
                }
              )
            }
          >
            {t('salesSetup.disconnect')}
          </Button>
        </Show>
        <Button variant="secondary" size="sm" onClick={() => setIsOpen(true)}>
          {props.isConnected
            ? t('salesSetup.replace')
            : t('salesSetup.connect')}
        </Button>
      </SettingsRow>
      {/* Beside the row, which reads its children twice. */}
      <Show when={isOpen()}>
        <ConnectionDialog
          name={name()}
          detail={props.detail}
          fields={props.fields}
          isPending={change.isPending}
          onClose={() => setIsOpen(false)}
          onConnect={(body) =>
            change.mutate(
              { path: path(), body },
              {
                onSuccess: () => {
                  setIsOpen(false);
                  toast.success(
                    t('salesSetup.connectionSaved', { name: name() })
                  );
                },
                onError: showFailure,
              }
            )
          }
        />
      </Show>
    </>
  );
}

const modes = [
  { value: 'sample', label: 'salesSetup.modeSample' },
  { value: 'sandbox', label: 'salesSetup.modeSandbox' },
  { value: 'live', label: 'salesSetup.modeLive' },
] as const;

const modeHints = {
  sample: 'salesSetup.modeSampleHint',
  sandbox: 'salesSetup.modeSandboxHint',
  live: 'salesSetup.modeLiveHint',
} as const;

export function DhlSection(props: {
  settings: Settings;
  isConnected: boolean;
  isSaving: boolean;
  onChange: (fields: Partial<Settings['dhl']>) => void;
}) {
  const dhl = () => props.settings.dhl;
  const check = useCheckDhl();
  return (
    <SettingsSection title={t('salesSetup.dhl')}>
      <div class="grid gap-3">
        <FieldGroup
          label={t('salesSetup.dhlMode')}
          hint={t(modeHints[dhl().mode])}
        >
          <Tabs
            aria-label={t('salesSetup.dhlMode')}
            options={modes.map(({ value, label }) => ({
              value,
              label: t(label),
            }))}
            value={dhl().mode}
            onChange={(mode) => {
              if (mode !== dhl().mode) props.onChange({ mode });
            }}
          />
        </FieldGroup>
        <div class="grid grid-cols-2 gap-x-4 gap-y-3 @max-[560px]:grid-cols-1">
          <ChoiceSetting
            label={t('salesSetup.labelFormat')}
            options={[
              { id: 'A4', name: t('salesSetup.formatSheet') },
              { id: '910-300-400', name: t('salesSetup.formatThermal') },
            ]}
            value={dhl().labelFormat}
            onSave={(id) =>
              props.onChange({
                labelFormat: id === 'A4' ? 'A4' : '910-300-400',
              })
            }
          />
          <Show when={dhl().mode !== 'sample'}>
            <TextSetting
              label={t('salesSetup.billingNumber')}
              hint={t('salesSetup.billingNumberHint')}
              wrong={t('salesSetup.wrongBillingNumber')}
              value={dhl().billingNumber}
              schema={settingsSchema.shape.dhl.shape.billingNumber}
              onSave={(billingNumber) => props.onChange({ billingNumber })}
            />
          </Show>
        </div>
      </div>
      <Show when={dhl().mode !== 'sample'}>
        <SettingsCard class="mt-2">
          <ConnectionRow
            provider="dhl"
            label={t('salesSetup.dhlAccount')}
            detail={t('salesSetup.dhlDetail')}
            isConnected={props.isConnected}
            fields={[
              {
                key: 'user',
                label: t('salesSetup.dhlUser'),
                hint: t('salesSetup.dhlUserHint'),
                isVisible: true,
              },
              {
                key: 'password',
                label: t('salesSetup.dhlPassword'),
                hint: t('salesSetup.dhlUserHint'),
              },
              {
                key: 'apiKey',
                label: t('salesSetup.apiKey'),
                hint: t('salesSetup.dhlKeyHint'),
                isVisible: true,
              },
              {
                key: 'apiSecret',
                label: t('salesSetup.apiSecret'),
                hint: t('salesSetup.dhlKeyHint'),
              },
            ]}
          />
          <Show when={props.isConnected}>
            <SettingsRow
              label={t('salesSetup.check')}
              description={t('salesSetup.checkDetail')}
            >
              <Button
                variant="secondary"
                size="sm"
                loading={check.isPending}
                disabled={props.isSaving || dhl().billingNumber === ''}
                onClick={() =>
                  check.mutate(undefined, {
                    onSuccess: () => toast.success(t('salesSetup.checked')),
                    onError: showFailure,
                  })
                }
              >
                {t('salesSetup.check')}
              </Button>
            </SettingsRow>
          </Show>
        </SettingsCard>
      </Show>
    </SettingsSection>
  );
}

export function PaymentSection(props: {
  connections: SettingsAnswer['connections'];
}) {
  const services = [
    { provider: 'mollie', hint: 'salesSetup.mollieHint' },
    { provider: 'stripe', hint: 'salesSetup.stripeHint' },
  ] as const;
  return (
    <SettingsSection
      title={t('salesSetup.payment')}
      description={t('salesSetup.paymentDetail')}
    >
      <SettingsCard>
        <For each={services}>
          {({ provider, hint }) => (
            <ConnectionRow
              provider={provider}
              label={names[provider]}
              detail={t(hint)}
              isConnected={props.connections.includes(provider)}
              fields={[{ key: 'key', label: t('salesSetup.key') }]}
            />
          )}
        </For>
      </SettingsCard>
    </SettingsSection>
  );
}
