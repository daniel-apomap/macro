import type { PartialDictionary } from '../dictionary';

export default {
  notFoundTitle:
    'Diese Agentensitzung wurde gelöscht oder ist nicht mehr verfügbar',
  notFoundDescription:
    'Der Link ist möglicherweise veraltet. Öffnen Sie unter „Agenten“ eine andere Sitzung.',
  noAccessTitle: 'Sie haben keinen Zugriff auf diese Agentensitzung',
  noAccessDescription:
    'Bitten Sie eine beteiligte Person, sie für Sie freizugeben.',
  loadFailedTitle: 'Diese Agentensitzung konnte nicht geladen werden',
  startFailedTitle: 'Dieser Agent konnte nicht gestartet werden',
  retry: 'Erneut versuchen',
} satisfies NonNullable<PartialDictionary['agentSessionLoad']>;
