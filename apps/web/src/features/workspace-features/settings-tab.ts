import { t } from '@app/lib/i18n';
import settingsNavMessages from '@app/lib/i18n/locales/en/settings-nav';
import type { SettingsTabItem } from '@core/constant/settingsTabsConfig';
import FlagIcon from '@icon/system/regular/flag.svg';

/**
 * Settings → Team → Features, which only a self-hosted build has. The settings
 * tab list reads this while it loads, so import nothing that could lead back
 * to it.
 */
export const WORKSPACE_FEATURES_TAB_ITEMS: SettingsTabItem[] =
  import.meta.env.MODE === 'selfhost'
    ? [
        {
          tab: 'Features',
          get label() {
            return t('settingsNav.tabFeatures');
          },
          englishLabel: settingsNavMessages.tabFeatures,
          icon: FlagIcon,
          keywords: ['feature flags', 'beta', 'enable', 'disable', 'workspace'],
        },
      ]
    : [];
