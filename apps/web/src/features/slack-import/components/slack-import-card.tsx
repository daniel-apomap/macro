import { t } from '@app/lib/i18n';
import SlackIcon from '@icon/slack-color.svg';
import { Button } from '@ui';
import type { JSX } from 'solid-js';
import { IntegrationRow, SettingsSurface } from '../../settings/primitives';

type Props = { onOpen(trigger: HTMLButtonElement): void };

/** The Integrations row that opens the team's Slack export importer. */
export function SlackImportCard(props: Props): JSX.Element {
  return (
    <SettingsSurface>
      <IntegrationRow
        icon={<SlackIcon />}
        title={t('settingsIntegrations.archiveExport')}
        description={t('settingsIntegrations.archiveDescription')}
      >
        <Button
          variant="secondary"
          size="sm"
          onClick={(event) => props.onOpen(event.currentTarget)}
        >
          {t('settingsIntegrations.importSlack')}
        </Button>
      </IntegrationRow>
    </SettingsSurface>
  );
}
