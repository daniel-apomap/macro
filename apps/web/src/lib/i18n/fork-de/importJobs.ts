import type { PartialDictionary } from '../dictionary';

export default {
  trayLabel: 'Importe',
  summary: { one: '{{count}} Import', other: '{{count}} Importe' },
  showImports: 'Importe anzeigen',
  hideImports: 'Importe ausblenden',
  openImport: 'Import aus {{source}} öffnen',
  dismissImport: 'Import aus {{source}} ausblenden',
  scanningPages: {
    one: '{{count}} Seite wird geprüft',
    other: '{{count}} Seiten werden geprüft',
  },
  scanningIssues: {
    one: '{{count}} Ticket wird gelesen',
    other: '{{count}} Tickets werden gelesen',
  },
  scanningTasks: {
    one: '{{count}} Aufgabe wird gelesen',
    other: '{{count}} Aufgaben werden gelesen',
  },
  scanningRecords: {
    one: '{{count}} Datensatz wird gelesen',
    other: '{{count}} Datensätze werden gelesen',
  },
  findingChannels: 'Kanäle werden gesucht',
  deciding: {
    one: 'Importentscheidung für {{count}} Element läuft',
    other: 'Importentscheidung für {{count}} Elemente läuft',
  },
  awaitingApproval: 'Warten auf Ihre Genehmigung',
  choosingChannels: 'Kanäle in den Einstellungen auswählen',
  importing: {
    one: '{{done}} von {{count}} importiert',
    other: '{{done}} von {{count}} importiert',
  },
  importingChannels: {
    one: '{{count}} Kanal wird importiert',
    other: '{{count}} Kanäle werden importiert',
  },
  completed: 'Importiert',
  completedPartly: 'Mit einigen Problemen importiert',
  completedNothing: 'Nichts importiert',
  completedWithProblems: {
    one: 'Mit {{count}} Problem importiert',
    other: 'Mit {{count}} Problemen importiert',
  },
  reconnect: '{{source}} erneut verbinden',
  viewDetails: 'Details anzeigen',
  reconnected: '{{source}} ist wieder verbunden',
  reconnectedNext: 'Bitten Sie den Agenten, den Import erneut zu planen.',
  reconnectFailed: '{{source}} konnte nicht erneut verbunden werden',
  failed: 'Import fehlgeschlagen',
  failedAccessLost: 'Fehlgeschlagen: Zugriff auf {{source}} verloren',
  failedConnectionUnavailable:
    'Fehlgeschlagen: {{source}} konnte nicht verwendet werden',
  failedNotConnected: 'Fehlgeschlagen: {{source}} nicht verbunden',
  failedNotFound: 'Fehlgeschlagen: Ein Teil der Inhalte ist nicht freigegeben',
  failedForbidden: 'Fehlgeschlagen: Kein Zugriff auf einen Teil von {{source}}',
  failedRateLimited: 'Fehlgeschlagen: Zu viele Anfragen an {{source}}',
  failedUnreachable: 'Fehlgeschlagen: {{source}} nicht erreichbar',
  failedUsageRefused: 'Fehlgeschlagen: KI-Nutzung abgelehnt',
  failedInterrupted: 'Vorzeitig beendet',
  cancelled: 'Import abgebrochen',
  scanningFiles: {
    one: '{{count}} Datei wird gelesen',
    other: '{{count}} Dateien werden gelesen',
  },
  failedProjectQuota:
    'Fehlgeschlagen: Tageskontingent für {{source}} aufgebraucht',
} satisfies NonNullable<PartialDictionary['importJobs']>;
