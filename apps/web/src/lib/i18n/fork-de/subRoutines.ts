import type { PartialDictionary } from '../dictionary';

export default {
  count: {
    one: '{{count}} Unterroutine',
    other: '{{count}} Unterroutinen',
  },
  toggle: {
    one: '{{count}} Unterroutine ein- oder ausblenden',
    other: '{{count}} Unterroutinen ein- oder ausblenden',
  },
  finished: {
    one: 'Abgeschlossen: {{count}}',
    other: 'Abgeschlossen: {{count}}',
  },
  pausedWithParent: 'Zusammen mit der übergeordneten Routine pausiert',
  sectionTitle: 'Von dieser Routine erstellt',
  sectionAside: 'Werden mit dieser Routine pausiert und gelöscht',
  none: 'Keine der von dieser Routine erstellten Unterroutinen ist noch aktiv.',
  showFinished: 'Abgeschlossene anzeigen',
  hideFinished: 'Abgeschlossene ausblenden',
  finishedRow: 'Abgeschlossen',
  pausedRow: 'Pausiert',
  activeRow: 'Aktiv',
  runningRow: 'Läuft',
  createdBy: 'Erstellt von „{{name}}“',
  createdByGone: 'Von einer anderen Routine erstellt',
  keep: 'Als eigene Routine behalten',
  kept: 'Als eigene Routine übernommen',
  deleteNote: {
    one: 'Die {{count}} erstellte Unterroutine wird ebenfalls gelöscht.',
    other: 'Die {{count}} erstellten Unterroutinen werden ebenfalls gelöscht.',
  },
  runCreated: 'Erstellt',
} satisfies NonNullable<PartialDictionary['subRoutines']>;
