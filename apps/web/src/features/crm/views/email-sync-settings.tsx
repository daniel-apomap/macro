import { t } from '@app/lib/i18n';
import { ToggleSwitch } from '@ui';
import { Spinner } from '@ui/components/Spinner';
import { Show } from 'solid-js';
import {
  SettingsCard,
  SettingsRow,
  SettingsSection,
} from '../../settings/primitives';
import { useIsTeamAdmin, useTeamCrmConfig } from './use-crm';

function PersonalEmailsRow() {
  const isTeamAdmin = useIsTeamAdmin();
  const settings = useTeamCrmConfig();
  const excluded = () => settings.config().excludePersonalEmails ?? true;
  return (
    <SettingsRow
      label={t('crm.excludePersonalEmail')}
      description={
        isTeamAdmin()
          ? t('crm.excludePersonalEmailDescription')
          : t('crm.excludePersonalEmailAdminOnly')
      }
    >
      <Show when={settings.update.isPending}>
        <Spinner
          size="sm"
          label={t('formEditor.saving')}
          class="text-ink-muted"
        />
      </Show>
      <ToggleSwitch
        size="md"
        label={t('crm.excludePersonalEmail')}
        labelClass="sr-only"
        checked={excluded()}
        disabled={
          !isTeamAdmin() || settings.isLoading() || settings.update.isPending
        }
        onChange={(next) =>
          settings.update.mutate({ excludePersonalEmails: next })
        }
      />
    </SettingsRow>
  );
}

/** Team controls over what email sync brings into the CRM. */
export function EmailSyncSection() {
  return (
    <SettingsSection title={t('crm.emailSync')}>
      <SettingsCard>
        <PersonalEmailsRow />
      </SettingsCard>
    </SettingsSection>
  );
}
