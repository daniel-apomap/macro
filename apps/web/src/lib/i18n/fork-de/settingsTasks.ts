import type { PartialDictionary } from '../dictionary';

export default {
  completion: 'Aufgabenabschluss',
  personal: 'Persönlich',
  team: 'Team',
  preventCompletingBlockedTasks: 'Abschluss blockierter Aufgaben verhindern',
  saveFailed:
    'Einstellungen zum Aufgabenabschluss konnten nicht gespeichert werden.',
  loadFailed:
    'Einstellungen zum Aufgabenabschluss konnten nicht geladen werden.',
} satisfies NonNullable<PartialDictionary['settingsTasks']>;
