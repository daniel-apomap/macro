import { t } from '@app/lib/i18n';
import KeyIcon from '@icon/system/regular/key.svg';
import { Button } from '@ui';
import { For, Show } from 'solid-js';
import { BotFormSection } from './BotFormSection';
import { CredentialField } from './CredentialField';
import { channelWebhookUrl } from './webhook';

type BotWebhookChannel = {
  id: string;
  name: string;
};

type BotWebhooksSectionProps = {
  channels: BotWebhookChannel[];
  onNewToken: () => void;
};

export function BotWebhooksSection(props: BotWebhooksSectionProps) {
  return (
    <BotFormSection
      title={t('settingsBots.webhooks')}
      description={t('settingsBots.webhooksDescription')}
      action={
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={props.onNewToken}
        >
          <KeyIcon class="size-3 touch:size-6 shrink-0 pointer-events-none" />
          {t('settingsBots.newToken')}
        </Button>
      }
    >
      <Show
        when={props.channels.length > 0}
        fallback={
          <p class="text-xs text-ink-muted">
            {t('settingsBots.addForWebhook')}
          </p>
        }
      >
        <div class="flex flex-col gap-4">
          <For each={props.channels}>
            {(channel) => (
              <CredentialField
                label={channel.name}
                value={channelWebhookUrl(channel.id)}
                help={t('settingsBots.webhookUrl')}
              />
            )}
          </For>
        </div>
      </Show>
    </BotFormSection>
  );
}
