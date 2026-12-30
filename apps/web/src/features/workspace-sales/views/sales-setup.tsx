import { botAssignableChannelOptions } from '@app/features/channel/Bots/botChannelOptions';
import { formatLocale, t } from '@app/lib/i18n';
import { toast } from '@core/component/Toast/Toast';
import { useChannelDirectory } from '@core/context/channels';
import { fireAndForget } from '@core/util/fireAndForget';
import { queryReadyGate } from '@queries/gate';
import { Button } from '@ui';
import { createMemo, For, type ParentProps, Show } from 'solid-js';
import {
  SettingsCard,
  SettingsPage,
  SettingsRow,
  SettingsSection,
} from '../../settings/primitives';
import { Field } from '../components/fields';
import {
  ChoiceSetting,
  NumberSetting,
  TextSetting,
} from '../components/setting-field';
import {
  amountFields,
  type DealMapping,
  dealSteps,
  guessMapping,
  stageFields,
  withStageField,
} from '../core/deal-mapping';
import { type Mailbox, type Settings, settingsSchema } from '../core/quote';
import { refusalText } from '../core/refusals';
import {
  useEditSalesSettings,
  useMailboxesQuery,
  usePendingSettingsEdits,
  usePipelinesQuery,
  useSalesSettingsQuery,
} from '../queries/settings';
import { DhlSection, LogoField, PaymentSection } from './setup-connections';

const companySchema = settingsSchema.shape.company.shape;
const quotesSchema = settingsSchema.shape.quotes.shape;
const ordersSchema = settingsSchema.shape.orders.shape;

/** Where a company of this workspace can be. */
const countries = [
  ...['AT', 'BE', 'CH', 'CZ', 'DE', 'DK', 'ES', 'FR', 'GB', 'IT', 'LI', 'LU'],
  ...['NL', 'PL', 'SE'],
];

/** Changes one part of the settings, such as the company. */
type EditPart = <K extends keyof Settings>(
  part: K,
  fields: Partial<Settings[K]>
) => void;

type PartProps = { settings: Settings; edit: EditPart };

function FieldGrid(props: ParentProps) {
  return (
    <div class="grid grid-cols-2 gap-x-4 gap-y-3 @max-[560px]:grid-cols-1">
      {props.children}
    </div>
  );
}

/**
 * Settings → Sales setup: the company on its documents, numbering, where
 * results go in Macro, and the parcel and payment services. A field is stored
 * when someone leaves it.
 */
export function SalesSetup() {
  const query = useSalesSettingsQuery();
  const pending = usePendingSettingsEdits();
  const save = useEditSalesSettings((error) =>
    toast.failure(refusalText(error))
  );
  const answer = () => (queryReadyGate(query) ? query.data : undefined);
  const settings = createMemo(() => {
    const stored = answer()?.settings;
    return stored && pending().reduce((next, edit) => edit(next), stored);
  });
  const edit: EditPart = (part, fields) =>
    save.mutate((current) => ({
      ...current,
      [part]: { ...current[part], ...fields },
    }));

  return (
    <SettingsPage
      title={t('settingsNav.tabSalesSetup')}
      description={t('salesSetup.setupDescription')}
      actions={
        <span role="status" class="text-sm text-ink/60">
          <Show when={pending().length > 0 || save.isSuccess}>
            {pending().length > 0
              ? t('salesSetup.saving')
              : t('salesSetup.saved')}
          </Show>
        </span>
      }
    >
      <Show when={query.isPending}>
        <SettingsCard>
          <SettingsRow label={t('sales.loading')} muted />
        </SettingsCard>
      </Show>
      <Show when={query.isError && !answer()}>
        <SettingsCard>
          <SettingsRow label={t('salesSetup.loadFailed')}>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => fireAndForget(query.refetch(), 'sales-setup')}
            >
              {t('common.retry')}
            </Button>
          </SettingsRow>
        </SettingsCard>
      </Show>
      <Show when={settings()}>
        {(current) => (
          <>
            <CompanySection
              settings={current()}
              edit={edit}
              hasLogo={answer()?.hasLogo ?? false}
            />
            <MailboxSection
              mailbox={current().mailbox}
              enabled={answer()?.canSendMail ?? false}
              onSave={(mailbox) =>
                save.mutate((latest) => ({ ...latest, mailbox }))
              }
            />
            <DocumentsSection settings={current()} edit={edit} />
            <CustomerPageSection settings={current()} edit={edit} />
            <HandoverSection
              settings={current()}
              setChannel={(channel) =>
                save.mutate((latest) => ({ ...latest, channel }))
              }
              setDeal={(deal) => save.mutate((latest) => ({ ...latest, deal }))}
            />
            <DhlSection
              settings={current()}
              isConnected={answer()?.connections.includes('dhl') ?? false}
              isSaving={pending().length > 0}
              onChange={(fields) => edit('dhl', fields)}
            />
            <PaymentSection connections={answer()?.connections ?? []} />
          </>
        )}
      </Show>
    </SettingsPage>
  );
}

function CompanySection(props: PartProps & { hasLogo: boolean }) {
  const company = () => props.settings.company;
  const countryNames = new Intl.DisplayNames(formatLocale(), {
    type: 'region',
  });
  const countryOptions = () =>
    [...new Set([...countries, company().country])]
      .map((id) => ({ id, name: countryNames.of(id) ?? id }))
      .sort((a, b) => a.name.localeCompare(b.name));
  return (
    <SettingsSection title={t('salesSetup.company')}>
      <FieldGrid>
        <TextSetting
          label={t('salesSetup.companyName')}
          value={company().name}
          schema={companySchema.name}
          onSave={(name) => props.edit('company', { name })}
        />
        <TextSetting
          label={t('sales.email')}
          type="email"
          value={company().email}
          schema={companySchema.email}
          wrong={t('salesSetup.wrongEmail')}
          onSave={(email) => props.edit('company', { email })}
        />
        <TextSetting
          label={t('sales.street')}
          value={company().street}
          schema={companySchema.street}
          onSave={(street) => props.edit('company', { street })}
        />
        <TextSetting
          label={t('salesSetup.phone')}
          type="tel"
          value={company().phone}
          schema={companySchema.phone}
          onSave={(phone) => props.edit('company', { phone })}
        />
        <TextSetting
          label={t('sales.postalCode')}
          value={company().postalCode}
          schema={companySchema.postalCode}
          onSave={(postalCode) => props.edit('company', { postalCode })}
        />
        <TextSetting
          label={t('sales.city')}
          value={company().city}
          schema={companySchema.city}
          onSave={(city) => props.edit('company', { city })}
        />
        <ChoiceSetting
          label={t('salesSetup.country')}
          options={countryOptions()}
          value={company().country}
          onSave={(country) => props.edit('company', { country })}
        />
        <Field label={t('salesSetup.color')}>
          <input
            type="color"
            class="h-8 w-16 rounded-lg border border-edge-frame bg-control p-1 touch:h-10"
            value={company().color}
            onChange={(event) =>
              props.edit('company', { color: event.currentTarget.value })
            }
          />
        </Field>
        <LogoField hasLogo={props.hasLogo} />
        <TextSetting
          label={t('salesSetup.footer')}
          hint={t('salesSetup.footerHint')}
          isLong
          value={company().footer}
          schema={companySchema.footer}
          onSave={(footer) => props.edit('company', { footer })}
        />
      </FieldGrid>
    </SettingsSection>
  );
}

function DocumentsSection(props: PartProps) {
  const quotes = () => props.settings.quotes;
  const prefixProps = {
    wrong: t('salesSetup.wrongPrefix'),
    schema: ordersSchema.prefix,
  };
  return (
    <SettingsSection title={t('salesSetup.documents')}>
      <FieldGrid>
        <TextSetting
          {...prefixProps}
          label={t('salesSetup.prefix')}
          value={quotes().prefix}
          onSave={(prefix) => props.edit('quotes', { prefix })}
        />
        <NumberSetting
          label={t('salesSetup.firstNumber')}
          hint={t('salesSetup.firstNumberHint')}
          value={quotes().firstNumber}
          schema={quotesSchema.firstNumber}
          min={1}
          max={9_999_999}
          onSave={(firstNumber) => props.edit('quotes', { firstNumber })}
        />
        <TextSetting
          {...prefixProps}
          label={t('salesSetup.orderPrefix')}
          value={props.settings.orders.prefix}
          onSave={(prefix) => props.edit('orders', { prefix })}
        />
        <TextSetting
          {...prefixProps}
          label={t('salesSetup.supplyPrefix')}
          value={props.settings.orders.supplyPrefix}
          onSave={(supplyPrefix) => props.edit('orders', { supplyPrefix })}
        />
        <NumberSetting
          label={t('salesSetup.validDays')}
          value={quotes().validDays}
          schema={quotesSchema.validDays}
          min={1}
          max={365}
          onSave={(validDays) => props.edit('quotes', { validDays })}
        />
        <NumberSetting
          label={t('salesSetup.paymentDays')}
          value={quotes().paymentDays}
          schema={quotesSchema.paymentDays}
          min={0}
          max={120}
          onSave={(paymentDays) => props.edit('quotes', { paymentDays })}
        />
        <NumberSetting
          label={t('salesSetup.taxPercent')}
          value={quotes().taxPercent}
          schema={quotesSchema.taxPercent}
          unit="%"
          min={0}
          max={50}
          maxDecimals={2}
          onSave={(taxPercent) => props.edit('quotes', { taxPercent })}
        />
        <ChoiceSetting
          label={t('salesSetup.language')}
          options={[
            { id: 'de', name: t('salesSetup.german') },
            { id: 'en', name: t('salesSetup.english') },
          ]}
          value={quotes().language}
          onSave={(language) =>
            props.edit('quotes', {
              language: language === 'en' ? 'en' : 'de',
            })
          }
        />
        <div class="col-span-full">
          <TextSetting
            label={t('salesSetup.terms')}
            hint={t('salesSetup.termsHint')}
            isLong
            value={quotes().terms}
            schema={quotesSchema.terms}
            onSave={(terms) => props.edit('quotes', { terms })}
          />
        </div>
      </FieldGrid>
    </SettingsSection>
  );
}

function CustomerPageSection(props: PartProps) {
  const company = () => props.settings.company;
  return (
    <SettingsSection
      title={t('salesSetup.customerPage')}
      description={t('salesSetup.customerPageDetail')}
    >
      <FieldGrid>
        <TextSetting
          label={t('salesSetup.imprintUrl')}
          type="url"
          value={company().imprintUrl}
          schema={companySchema.imprintUrl}
          wrong={t('salesSetup.wrongUrl')}
          onSave={(imprintUrl) => props.edit('company', { imprintUrl })}
        />
        <TextSetting
          label={t('salesSetup.privacyUrl')}
          type="url"
          value={company().privacyUrl}
          schema={companySchema.privacyUrl}
          wrong={t('salesSetup.wrongUrl')}
          onSave={(privacyUrl) => props.edit('company', { privacyUrl })}
        />
      </FieldGrid>
    </SettingsSection>
  );
}

/** Select menus need an id for "none". */
const none = 'none';

function MailboxSection(props: {
  mailbox: Mailbox | null;
  enabled: boolean;
  onSave: (mailbox: Mailbox | null) => void;
}) {
  const query = useMailboxesQuery(() => props.enabled);
  const available = () => query.data?.mailboxes ?? [];
  const missing = () =>
    props.mailbox &&
    !available().some(
      ({ id, email }) =>
        id === props.mailbox?.id && email === props.mailbox.email
    );
  const options = createMemo(() => {
    const choices = available().map(({ id, email }) => ({ id, name: email }));
    if (missing() && props.mailbox)
      choices.push({ id: 'missing', name: props.mailbox.email });
    return [{ id: none, name: t('salesSetup.mailOff') }, ...choices];
  });
  return (
    <SettingsSection title={t('salesSetup.customerMail')}>
      <ChoiceSetting
        label={t('salesSetup.mailbox')}
        value={missing() ? 'missing' : (props.mailbox?.id ?? none)}
        options={options()}
        isDisabled={!props.enabled || !query.isSuccess}
        hint={
          !props.enabled || query.isError || (query.isSuccess && missing())
            ? t('sales.mailboxUnavailable')
            : t('salesSetup.mailboxHint')
        }
        onSave={(id) => {
          if (id === none) return props.onSave(null);
          const mailbox = available().find((item) => item.id === id);
          if (mailbox) props.onSave(mailbox);
        }}
      />
    </SettingsSection>
  );
}

function HandoverSection(props: {
  settings: Settings;
  setChannel: (channel: Settings['channel']) => void;
  setDeal: (deal: Settings['deal']) => void;
}) {
  const directory = useChannelDirectory();
  const pipelines = usePipelinesQuery();
  const loaded = () =>
    queryReadyGate(pipelines) ? pipelines.data.pipelines : undefined;
  const channelOptions = createMemo(() => {
    const chosen = props.settings.channel;
    const options = botAssignableChannelOptions(directory.channels());
    // The person may not be in the channel someone else chose.
    const isListed = !chosen || options.some(({ id }) => id === chosen.id);
    return [
      { id: none, name: t('salesSetup.noChannel') },
      ...options,
      ...(isListed ? [] : [chosen]),
    ];
  });
  const deal = () => props.settings.deal;
  const pipeline = () => loaded()?.find(({ id }) => id === deal()?.pipelineId);

  return (
    <SettingsSection title={t('salesSetup.handover')}>
      <FieldGrid>
        <ChoiceSetting
          label={t('salesSetup.channel')}
          hint={t('salesSetup.channelHint')}
          options={channelOptions()}
          value={props.settings.channel?.id ?? none}
          onSave={(id) => {
            const channel = channelOptions().find(
              (option) => option.id === id && id !== none
            );
            props.setChannel(channel ?? null);
          }}
        />
        <ChoiceSetting
          label={t('salesSetup.pipeline')}
          hint={pipelines.isError ? t('salesSetup.pipelinesFailed') : undefined}
          isDisabled={!loaded()}
          options={[
            { id: none, name: t('salesSetup.noPipeline') },
            ...(loaded() ?? []).filter(
              (entry) => stageFields(entry).length > 0
            ),
          ]}
          value={deal()?.pipelineId ?? none}
          onSave={(id) => {
            const chosen = loaded()?.find((entry) => entry.id === id);
            props.setDeal((chosen && guessMapping(chosen)) ?? null);
          }}
        />
        <Show when={deal()}>
          {(mapping) => (
            <Show when={pipeline()}>
              {(chosen) => (
                <DealFields
                  deal={mapping()}
                  pipeline={chosen()}
                  onChange={props.setDeal}
                />
              )}
            </Show>
          )}
        </Show>
      </FieldGrid>
    </SettingsSection>
  );
}

const stepLabels = {
  sent: 'salesSetup.stageSent',
  trial: 'salesSetup.stageTrial',
  won: 'salesSetup.stageWon',
  lost: 'salesSetup.stageLost',
} as const;

function DealFields(props: {
  deal: DealMapping;
  pipeline: NonNullable<Parameters<typeof guessMapping>[0]>;
  onChange: (deal: DealMapping) => void;
}) {
  const named = (name: string) => ({ id: name, name });
  const stages = () =>
    stageFields(props.pipeline).find(
      (field) => field.name === props.deal.stageField
    )?.options ?? [];
  return (
    <>
      <ChoiceSetting
        label={t('salesSetup.stageField')}
        options={stageFields(props.pipeline).map(({ name }) => named(name))}
        value={props.deal.stageField}
        onSave={(name) =>
          props.onChange(withStageField(props.deal, props.pipeline, name))
        }
      />
      <ChoiceSetting
        label={t('salesSetup.amountField')}
        options={[
          { id: none, name: t('salesSetup.noAmount') },
          ...amountFields(props.pipeline).map(({ name }) => named(name)),
        ]}
        value={props.deal.amountField || none}
        onSave={(id) => {
          const field = amountFields(props.pipeline).find(
            ({ name }) => name === id
          );
          props.onChange({
            ...props.deal,
            amountField: field?.name ?? '',
            currencyField: field?.currencyField ?? '',
          });
        }}
      />
      <For each={dealSteps}>
        {(step) => (
          <ChoiceSetting
            label={t(stepLabels[step])}
            options={[
              { id: none, name: t('salesSetup.noStage') },
              ...stages().map(named),
            ]}
            value={props.deal.stages[step] || none}
            onSave={(id) =>
              props.onChange({
                ...props.deal,
                stages: {
                  ...props.deal.stages,
                  [step]: id === none ? '' : id,
                },
              })
            }
          />
        )}
      </For>
    </>
  );
}
