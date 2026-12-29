import { t } from '@app/lib/i18n';
import settingsNavMessages from '@app/lib/i18n/locales/en/settings-nav';
import type { SettingsTabItem } from '@core/constant/settingsTabsConfig';
import BrainIcon from '@icon/system/regular/brain.svg';
import FlagIcon from '@icon/system/regular/flag.svg';
import LockKeyIcon from '@icon/system/regular/lock-key.svg';
import WrenchIcon from '@icon/system/regular/wrench.svg';

/**
 * Settings → Team → Features, AI models and the sales pages, which only a
 * self-hosted build has. The settings tab list reads this while it loads, so
 * import nothing that could lead back to it.
 */
export const WORKSPACE_SETTINGS_TAB_ITEMS: SettingsTabItem[] =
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
        {
          tab: 'AI Models',
          get label() {
            return t('settingsNav.tabAiModels');
          },
          englishLabel: settingsNavMessages.tabAiModels,
          icon: BrainIcon,
          keywords: ['ai', 'model', 'mistral', 'agent', 'chat', 'default'],
        },
        {
          tab: 'Sales Access',
          get label() {
            return t('settingsNav.tabSalesAccess');
          },
          englishLabel: settingsNavMessages.tabSalesAccess,
          icon: LockKeyIcon,
          keywords: ['quote', 'stock', 'forecast', 'permission', 'access'],
        },
        {
          tab: 'Sales Setup',
          get label() {
            return t('settingsNav.tabSalesSetup');
          },
          englishLabel: settingsNavMessages.tabSalesSetup,
          icon: WrenchIcon,
          keywords: [
            'quote',
            'company',
            'logo',
            'number',
            'channel',
            'pipeline',
            'dhl',
            'shipping',
            'mollie',
            'stripe',
          ],
        },
      ]
    : [];
