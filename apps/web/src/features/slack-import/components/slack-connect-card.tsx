import { t } from '@app/lib/i18n';
import SlackIcon from '@icon/mcp-slack.svg';
import CaretRightIcon from '@icon/system/regular/caret-right.svg';

export function SlackConnectCard(props: { onConnect(): void }) {
  return (
    <button
      type="button"
      aria-label={t('settingsIntegrations.slackNoHistory')}
      class="flex w-full items-center gap-4 rounded-lg border border-edge-muted p-4 text-left hover:bg-ink/4 focus-visible:outline-accent"
      onClick={props.onConnect}
    >
      <SlackIcon aria-hidden="true" class="size-5 shrink-0 text-ink-muted" />
      <span class="flex-1 space-y-1">
        <span class="block text-sm font-medium text-ink">
          {t('settingsIntegrations.slackNoHistory')}
        </span>
        <span class="block text-xs text-ink-muted">
          {t('settingsIntegrations.archiveConnectDescription')}
        </span>
      </span>
      <CaretRightIcon aria-hidden="true" class="size-4 text-ink-extra-muted" />
    </button>
  );
}
