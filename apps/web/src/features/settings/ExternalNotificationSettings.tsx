import { t } from '@app/lib/i18n';
import { ToggleSwitch } from '@ui';
import { SettingsCard, SettingsRow, SettingsSection } from './primitives';

/** Delivery of messages from chats in other apps, such as linked WhatsApp. */
export function ExternalNotificationSettings(props: {
  whatsappOnMobile: boolean;
  disabled: boolean;
  onWhatsappOnMobileChange: (enabled: boolean) => void;
}) {
  return (
    <SettingsSection title={t('settingsNotifications.external')}>
      <SettingsCard>
        <SettingsRow
          label={t('settingsNotifications.whatsappMobile')}
          target="WhatsApp on mobile"
          description={t('settingsNotifications.whatsappMobileDescription')}
        >
          <ToggleSwitch
            size="md"
            label={t('settingsNotifications.whatsappMobile')}
            labelClass="sr-only"
            checked={props.whatsappOnMobile}
            disabled={props.disabled}
            onChange={props.onWhatsappOnMobileChange}
          />
        </SettingsRow>
      </SettingsCard>
    </SettingsSection>
  );
}
