import { t } from '@app/lib/i18n';
import settingsNavMessages from '@app/lib/i18n/locales/en/settings-nav';
import type { SettingsTabItem } from '@core/constant/settingsTabsConfig';
import BrainIcon from '@icon/system/regular/brain.svg';

/**
 * Settings → Team → AI models, which only a self-hosted build has. The
 * settings tab list reads this while it loads, so import nothing that could
 * lead back to it.
 */
export const WORKSPACE_AI_MODELS_TAB_ITEMS: SettingsTabItem[] =
  import.meta.env.MODE === 'selfhost'
    ? [
        {
          tab: 'AI Models',
          get label() {
            return t('settingsNav.tabAiModels');
          },
          englishLabel: settingsNavMessages.tabAiModels,
          icon: BrainIcon,
          keywords: ['ai', 'model', 'mistral', 'agent', 'chat', 'default'],
        },
      ]
    : [];
