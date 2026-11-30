import type { SettingsTabItem } from '@core/constant/settingsTabsConfig';
import FlagIcon from '@icon/system/regular/flag.svg';

/**
 * Settings → Team → Features, which only a self-hosted build has. Its label
 * stays English, like the page and the catalog it lists. The settings tab
 * list reads this while it loads, so import nothing that could lead back to it.
 */
export const WORKSPACE_FEATURES_TAB_ITEMS: SettingsTabItem[] =
  import.meta.env.MODE === 'selfhost'
    ? [
        {
          tab: 'Features',
          label: 'Features',
          englishLabel: 'Features',
          icon: FlagIcon,
          keywords: ['feature flags', 'beta', 'enable', 'disable', 'workspace'],
        },
      ]
    : [];
