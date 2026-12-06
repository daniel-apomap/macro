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
  deleteNote: {
    one: 'Die {{count}} erstellte Unterroutine wird ebenfalls gelöscht.',
    other: 'Die {{count}} erstellten Unterroutinen werden ebenfalls gelöscht.',
  },
  runCreated: 'Erstellt oder erneut gestartet',
  definitionLabel: 'Unterroutine {{name}}',
  nameLabel: 'Name der Unterroutine',
  namePlaceholder: 'Name der Unterroutine',
  changeIcon: 'Symbol der Unterroutine ändern',
  onceDynamic: 'Einmalig · dynamische Zeit',
  onceDynamicDetails:
    'Wird einmal ausgeführt, zu der Zeit, die der startende Schritt vorgibt',
  onceAfterMinutes: {
    one: 'Einmalig · {{count}} Min. später',
    other: 'Einmalig · {{count}} Min. später',
  },
  onceAfterHours: {
    one: 'Einmalig · {{count}} Stunde später',
    other: 'Einmalig · {{count}} Stunden später',
  },
  onceAfterDetails:
    'Wird einmal ausgeführt, so lange nach dem Start, sofern der startende Schritt keine Zeit vorgibt',
  repeats: 'Wiederholt sich · {{schedule}}',
  repeatsDetails:
    'Wiederholt sich nach Zeitplan in {{timezone}}, bis sie pausiert oder gelöscht wird',
  once: 'Einmalig',
  repeating: 'Wiederholt sich',
  startedByEvent: 'Bei einem Ereignis',
  inputs: 'Gestartet mit',
  unreadable:
    'Ihre Schritte können hier nicht angezeigt werden. Zeigen Sie den Code des startenden Schritts an.',
  notSpawned: 'Unterroutinen, die noch kein Schritt startet',
  unnamed: 'Unbenannte Routine',
  inlineNote:
    'Im Code dieses Schritts erstellt. Bitten Sie die KI, sie als Unterroutine zu definieren, um sie hier zu ändern.',
} satisfies NonNullable<PartialDictionary['subRoutines']>;
