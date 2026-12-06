import { t } from '@app/lib/i18n';
import {
  enableAsanaImport,
  enableAttioImport,
  enableClickupImport,
  enableGoogleDriveImport,
  type RemoteFlag,
} from '@core/constant/featureFlags';
import IconAirtable from '@icon/import/airtable.svg';
import IconAsana from '@icon/import/asana.svg';
import IconBox from '@icon/import/box.svg';
import { ClickUpIcon } from '@icon/import/clickup-icon';
import IconClose from '@icon/import/close.svg';
import IconConfluence from '@icon/import/confluence.svg';
import IconDropbox from '@icon/import/dropbox.svg';
import IconGoogleDrive from '@icon/import/google-drive.svg';
import IconHubSpot from '@icon/import/hubspot.svg';
import IconJira from '@icon/import/jira.svg';
import IconMonday from '@icon/import/monday.svg';
import IconNotion from '@icon/import/notion.svg';
import IconOneDrive from '@icon/import/onedrive.svg';
import IconSalesforce from '@icon/import/salesforce.svg';
import IconTrello from '@icon/import/trello.svg';
import IconGithub from '@icon/mcp-github.svg';
import IconLinear from '@icon/mcp-linear.svg';
import IconSlack from '@icon/slack-color.svg';
import IconAddressBook from '@icon/system/regular/address-book.svg';
import type {
  ImportCategory,
  ImportCategoryConfig,
  ImportIcon,
  ImportProvider,
} from './providers';

// Order is promotion order: the sidebar card shows these left to right and
// its copy names the first few. Sources with an import ledger lead.
// Each pitch fills one line and most of a second at the default sidebar width.
export const IMPORT_CATEGORIES: Record<ImportCategory, ImportCategoryConfig> = {
  files: {
    category: 'files',
    get headline() {
      return t('settingsIntegrations.importFilesHeadline');
    },
    get pitch() {
      return t('settingsIntegrations.importFilesPitch');
    },
    get action() {
      return t('settingsIntegrations.importFiles');
    },
    get dialogDescription() {
      return t('settingsIntegrations.importFilesDescription');
    },
    items: 'documents and files',
    destination: 'my Macro Drive',
    providers: [
      {
        appSlug: 'notion',
        name: 'Notion',
        get detail() {
          return t('settingsIntegrations.importPages');
        },
        icon: IconNotion as ImportIcon,
        ledger: 'notion',
      },
      {
        appSlug: 'google_drive',
        name: 'Google Drive',
        get detail() {
          return t('settingsIntegrations.importDocs');
        },
        icon: IconGoogleDrive as ImportIcon,
        ledger: 'google_drive',
        ledgerFlag: enableGoogleDriveImport,
      },
      {
        appSlug: 'dropbox',
        name: 'Dropbox',
        get detail() {
          return t('settingsIntegrations.importFolders');
        },
        icon: IconDropbox as ImportIcon,
      },
      {
        appSlug: 'microsoft_onedrive',
        name: 'OneDrive',
        get detail() {
          return t('settingsIntegrations.importFolders');
        },
        icon: IconOneDrive as ImportIcon,
      },
      {
        appSlug: 'box',
        name: 'Box',
        get detail() {
          return t('settingsIntegrations.importFolders');
        },
        icon: IconBox as ImportIcon,
      },
      {
        appSlug: 'confluence',
        name: 'Confluence',
        get detail() {
          return t('settingsIntegrations.importSpaces');
        },
        icon: IconConfluence as ImportIcon,
      },
    ],
  },
  tasks: {
    category: 'tasks',
    get headline() {
      return t('settingsIntegrations.importTasksHeadline');
    },
    get pitch() {
      return t('settingsIntegrations.importTasksPitch');
    },
    get action() {
      return t('settingsIntegrations.importTasksAction');
    },
    get dialogDescription() {
      return t('settingsIntegrations.importTasksDescription');
    },
    items: 'issues and tasks',
    destination: 'Macro tasks',
    providers: [
      {
        appSlug: 'linear',
        name: 'Linear',
        get detail() {
          return t('settingsIntegrations.importIssues');
        },
        icon: IconLinear as ImportIcon,
        ledger: 'linear',
      },
      {
        appSlug: 'jira',
        name: 'Jira',
        get detail() {
          return t('settingsIntegrations.importIssues');
        },
        icon: IconJira as ImportIcon,
        ledger: 'jira',
      },
      {
        appSlug: 'asana',
        name: 'Asana',
        get detail() {
          return t('settingsIntegrations.importTaskItems');
        },
        icon: IconAsana as ImportIcon,
        ledger: 'asana',
        ledgerFlag: enableAsanaImport,
      },
      {
        appSlug: 'clickup',
        name: 'ClickUp',
        get detail() {
          return t('settingsIntegrations.importTaskItems');
        },
        icon: ClickUpIcon,
        ledger: 'clickup',
        flag: enableClickupImport,
      },
      {
        appSlug: 'github',
        name: 'GitHub',
        get detail() {
          return t('settingsIntegrations.importIssues');
        },
        icon: IconGithub as ImportIcon,
        // Connects through the Macro GitHub account link.
      },
      {
        appSlug: 'trello',
        name: 'Trello',
        get detail() {
          return t('settingsIntegrations.importCards');
        },
        icon: IconTrello as ImportIcon,
      },
      {
        appSlug: 'monday',
        name: 'monday.com',
        get detail() {
          return t('settingsIntegrations.importItems');
        },
        icon: IconMonday as ImportIcon,
      },
    ],
  },
  crm: {
    category: 'crm',
    get headline() {
      return t('settingsIntegrations.importCrmHeadline');
    },
    get pitch() {
      return t('settingsIntegrations.importCrmPitch');
    },
    get action() {
      return t('settingsIntegrations.importCrmAction');
    },
    get dialogDescription() {
      return t('settingsIntegrations.importCrmDescription');
    },
    items: 'companies and contacts',
    destination: 'the Macro CRM',
    providers: [
      {
        appSlug: 'hubspot',
        name: 'HubSpot',
        get detail() {
          return t('settingsIntegrations.importCompaniesContactsDeals');
        },
        ledger: 'hubspot',
        icon: IconHubSpot as ImportIcon,
      },
      {
        appSlug: 'attio',
        name: 'Attio',
        get detail() {
          return t('settingsIntegrations.importCompaniesPeopleDeals');
        },
        ledger: 'attio',
        // Off until the REST reader is proved against a real Attio workspace.
        flag: enableAttioImport,
        // No Attio logo in the icon set yet: Macro's address-book glyph.
        icon: IconAddressBook as ImportIcon,
      },
      {
        appSlug: 'salesforce_rest_api',
        name: 'Salesforce',
        get detail() {
          return t('settingsIntegrations.importAccountsContacts');
        },
        icon: IconSalesforce as ImportIcon,
      },
      {
        appSlug: 'close',
        name: 'Close',
        get detail() {
          return t('settingsIntegrations.importLeadsContacts');
        },
        icon: IconClose as ImportIcon,
      },
      {
        appSlug: 'airtable_oauth',
        name: 'Airtable',
        get detail() {
          return t('settingsIntegrations.importBaseRecords');
        },
        icon: IconAirtable as ImportIcon,
      },
    ],
  },
  channels: {
    category: 'channels',
    get headline() {
      return t('settingsIntegrations.importChannelsHeadline');
    },
    get pitch() {
      return t('settingsIntegrations.importChannelsPitch');
    },
    get action() {
      return t('settingsIntegrations.importSlack');
    },
    get dialogDescription() {
      return t('settingsIntegrations.importChannelsDescription');
    },
    items: 'channels',
    destination: 'Macro channels',
    providers: [
      {
        appSlug: 'slack',
        name: 'Slack',
        get detail() {
          return t('settingsIntegrations.importChannels');
        },
        icon: IconSlack as ImportIcon,
        ledger: 'slack',
      },
    ],
  },
};

/** Whether a row's rollout flag is on for the user. */
export type FlagOn = (flag: RemoteFlag) => boolean;

/**
 * A category with only the providers offered now: a row waiting on a rollout
 * flag shows while `flagOn` says its flag is on, and a row whose ledger
 * import waits on one is an agent-led import until that flag is on. Pass a
 * reactive `flagOn` (`useImportFlags`) and read the result in a reactive scope.
 */
export function offeredCategory(
  config: ImportCategoryConfig,
  flagOn: FlagOn
): ImportCategoryConfig {
  return {
    ...config,
    providers: config.providers
      .filter((provider) => !provider.flag || flagOn(provider.flag))
      .map((provider) =>
        provider.ledgerFlag && !flagOn(provider.ledgerFlag)
          ? { ...provider, ledger: undefined }
          : provider
      ),
  };
}

/** Where Macro can import an app's data from, if it can. */
export function importSourceFor(
  appSlug: string,
  flagOn: FlagOn
): { config: ImportCategoryConfig; provider: ImportProvider } | undefined {
  for (const category of Object.values(IMPORT_CATEGORIES)) {
    const config = offeredCategory(category, flagOn);
    const provider = config.providers.find((row) => row.appSlug === appSlug);
    if (provider) return { config, provider };
  }
  return undefined;
}
