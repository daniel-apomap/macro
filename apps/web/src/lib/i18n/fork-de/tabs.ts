import type { PartialDictionary } from '../dictionary';

export default {
  tablist: 'Tabs',
  newTab: 'Neuer Tab',
  closeTab: 'Tab schließen',
  nextTab: 'Nächster Tab',
  previousTab: 'Vorheriger Tab',
  goToTab: 'Zu Tab {{number}} wechseln',
  goToLastTab: 'Zum letzten Tab wechseln',
  splitCount: {
    one: '{{count}} Bereich',
    other: '{{count}} Bereiche',
  },
  recordSections: 'Ansicht wechseln',
  recordSection: 'Ansicht: {{section}}',
  'record-overview': 'Übersicht',
  'record-team': 'Team',
  'record-emails': 'E-Mails',
  'record-files': 'Dateien',
  'record-tasks': 'Aufgaben',
  'record-projects': 'Projekte',
  'record-calls': 'Anrufe',
  'record-sales': 'Vertrieb',
  reopenClosedTab: 'Geschlossenen Tab wieder öffnen',
  renameTab: 'Tab umbenennen',
  resetTabName: 'Tabnamen zurücksetzen',
  tabName: 'Name des Tabs',
} satisfies NonNullable<PartialDictionary['tabs']>;
