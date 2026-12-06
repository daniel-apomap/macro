import { EmailRowStylePreview } from '@app/features/email-view/components/EmailRowStylePreview';
import {
  chosenEmailRowStyle,
  setEmailRowStyle,
} from '@app/features/email-view/primitives/email-row-style';
import { t } from '@app/lib/i18n';
import {
  markEmailReadOnOpen,
  setMarkEmailReadOnOpen,
} from '@app/preferences/email-read-on-open';
import { toast } from '@core/component/Toast/Toast';
import { useSettingsState } from '@core/constant/SettingsState';
import { useSettingsTabAvailable } from '@core/constant/settingsTabsConfig';
import { useUserId } from '@core/context/user';
import { useEmailLinks } from '@core/email-link';
import { fireAndForget } from '@core/util/fireAndForget';
import { useUpdateEmailSettingsMutation } from '@queries/email/settings';
import type { Link as EmailLink } from '@service-email/generated/schemas';
import { Button, Tabs, ToggleSwitch } from '@ui';
import { For, Show, Suspense } from 'solid-js';
import { EmailCard } from './Email';
import {
  SettingsCard,
  SettingsPage,
  SettingsRow,
  SettingsSection,
} from './primitives';
import { SignatureSection } from './SignatureSection';

/**
 * `displayOptions` shows the Mail row style; the phone settings sheet leaves
 * it out because phones always show Minimalist rows.
 */
export function EmailSettings(props: { displayOptions: boolean }) {
  const { openSettings } = useSettingsState();
  const isAvailable = useSettingsTabAvailable();
  return (
    <SettingsPage
      title={t('settingsNav.tabEmail')}
      description={t('settingsEmail.pageDescription')}
    >
      <SettingsSection
        title={t('settingsEmail.accounts')}
        target="Accounts"
        description={t('settingsEmail.accountsDescription')}
      >
        <Suspense
          fallback={
            <p role="status" class="text-sm text-ink-muted">
              {t('settingsEmail.loadingAccounts')}
            </p>
          }
        >
          <EmailCard />
        </Suspense>
      </SettingsSection>
      <Show when={props.displayOptions}>
        <SettingsSection
          title={t('settingsEmail.displayOptions')}
          target="Display options"
          description={t('settingsEmail.displayOptionsDescription')}
        >
          <EmailDisplayOptions />
        </SettingsSection>
      </Show>
      <SettingsSection title={t('settingsEmail.behavior')} target="Behavior">
        <EmailBehaviorOptions />
      </SettingsSection>
      <SettingsSection
        title={t('settingsEmail.signatures')}
        target="Signatures"
        description={t('settingsEmail.signaturesDescription')}
      >
        <Suspense
          fallback={
            <p role="status" class="text-sm text-ink-muted">
              {t('settingsEmail.loadingSignatures')}
            </p>
          }
        >
          <EmailSignatures />
        </Suspense>
      </SettingsSection>
      <SettingsSection
        title={t('settingsEmail.readReceipts')}
        description={t('settingsEmail.readReceiptsDescription')}
      >
        <Suspense
          fallback={
            <p role="status" class="text-sm text-ink-muted">
              {t('settingsEmail.loadingAccounts')}
            </p>
          }
        >
          <EmailReadReceipts />
        </Suspense>
      </SettingsSection>
      <Show when={isAvailable('Notifications') || isAvailable('Calendar')}>
        <SettingsSection title={t('settingsEmail.relatedSettings')}>
          <SettingsCard>
            <Show when={isAvailable('Notifications')}>
              <SettingsRow
                stackOnNarrow
                label={t('settingsEmail.emailNotifications')}
                description={t('settingsEmail.emailNotificationsDescription')}
              >
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => openSettings('Notifications')}
                >
                  {t('settingsEmail.manageNotifications')}
                </Button>
              </SettingsRow>
            </Show>
            <Show when={isAvailable('Calendar')}>
              <SettingsRow
                stackOnNarrow
                label={t('settingsEmail.calendars')}
                description={t('settingsEmail.calendarsDescription')}
              >
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => openSettings('Calendar')}
                >
                  {t('settingsEmail.manageCalendars')}
                </Button>
              </SettingsRow>
            </Show>
          </SettingsCard>
        </SettingsSection>
      </Show>
    </SettingsPage>
  );
}

/** The Row style control and its live sample, as Display options shows them. */
export function EmailDisplayOptions() {
  return (
    <SettingsCard>
      {/* One card child, so the card draws no divider above the sample. */}
      <div>
        <SettingsRow stackOnNarrow label={t('settingsEmail.rowStyle')}>
          <Tabs
            aria-label={t('settingsEmail.rowStyle')}
            touch="segmented"
            size="sm"
            options={[
              { value: 'minimalist', label: t('settingsEmail.minimalist') },
              { value: 'classic', label: t('settingsEmail.classic') },
            ]}
            value={chosenEmailRowStyle()}
            onChange={setEmailRowStyle}
          />
        </SettingsRow>
        <EmailRowStylePreview
          rowStyle={chosenEmailRowStyle()}
          class="mx-4 mb-4"
        />
        <p class="sr-only">{t('settingsEmail.rowStyleDescription')}</p>
      </div>
    </SettingsCard>
  );
}

function EmailBehaviorOptions() {
  return (
    <SettingsCard>
      <SettingsRow label={t('settingsEmail.markReadOnOpen')}>
        <ToggleSwitch
          size="md"
          label={t('settingsEmail.markReadOnOpen')}
          labelClass="sr-only"
          checked={markEmailReadOnOpen()}
          onChange={setMarkEmailReadOnOpen}
        />
      </SettingsRow>
    </SettingsCard>
  );
}

function EmailSignatures() {
  const userId = useUserId();
  const { query } = useEmailLinks();
  const links = () => (query.isSuccess ? query.data.links : []);
  return (
    <Show
      when={!query.isError}
      fallback={
        <SettingsCard>
          <SettingsRow label={t('settingsEmail.signaturesUnavailable')}>
            <Button
              variant="secondary"
              onClick={() => fireAndForget(query.refetch(), 'email-settings')}
            >
              {t('common.tryAgain')}
            </Button>
          </SettingsRow>
        </SettingsCard>
      }
    >
      <Show
        when={!query.isPending}
        fallback={
          <p role="status" class="text-sm text-ink-muted">
            {t('settingsEmail.loadingSignatures')}
          </p>
        }
      >
        <For
          each={links()}
          fallback={
            <SettingsCard>
              <SettingsRow label={t('settingsEmail.connectForSignature')} />
            </SettingsCard>
          }
        >
          {(link) => (
            <Suspense
              fallback={
                <p role="status" class="text-sm text-ink-muted">
                  {t('settingsEmail.loadingSignature')}
                </p>
              }
            >
              <SignatureSection
                link={link}
                shared={link.macro_id !== userId()}
              />
            </Suspense>
          )}
        </For>
      </Show>
    </Show>
  );
}

function EmailReadReceipts() {
  const userId = useUserId();
  const { query } = useEmailLinks();
  const links = () =>
    (query.data?.links ?? []).filter((link) => link.macro_id === userId());
  return (
    <Show
      when={!query.isPending}
      fallback={
        <p role="status" class="text-sm text-ink-muted">
          {t('settingsEmail.loadingAccounts')}
        </p>
      }
    >
      <Show
        when={query.data}
        fallback={
          <SettingsCard>
            <SettingsRow label={t('settingsEmail.accountsUnavailable')}>
              <Button
                variant="outline"
                onClick={() => fireAndForget(query.refetch(), 'email-settings')}
              >
                {t('common.tryAgain')}
              </Button>
            </SettingsRow>
          </SettingsCard>
        }
      >
        <SettingsCard>
          <For
            each={links()}
            fallback={
              <SettingsRow label={t('settingsEmail.connectForReadReceipts')} />
            }
          >
            {(link) => <ReadReceiptsRow link={link} />}
          </For>
        </SettingsCard>
      </Show>
    </Show>
  );
}

function ReadReceiptsRow(props: { link: EmailLink }) {
  const updateSettings = useUpdateEmailSettingsMutation();
  return (
    <SettingsRow label={props.link.email_address}>
      <ToggleSwitch
        size="md"
        label={t('settingsEmail.readReceiptsFor', {
          email: props.link.email_address,
        })}
        labelClass="sr-only"
        checked={props.link.settings.read_receipts_enabled ?? true}
        disabled={updateSettings.isPending}
        onChange={(checked) =>
          updateSettings.mutate(
            {
              linkId: props.link.id,
              settings: { read_receipts_enabled: checked },
            },
            {
              onError: () =>
                toast.failure(t('settingsEmail.readReceiptsFailed')),
            }
          )
        }
      />
    </SettingsRow>
  );
}
