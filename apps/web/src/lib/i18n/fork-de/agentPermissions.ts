import type { PartialDictionary } from '../dictionary';

export default {
  permissions: 'Berechtigungen',
  showPermissions: 'Berechtigungen von {{name}} anzeigen',
  hidePermissions: 'Berechtigungen von {{name}} ausblenden',
  toolPermissions: 'Werkzeugberechtigungen',
  toolPermissionsDescription:
    'Wählen Sie für jede Aktion einen Standard. Ausnahmen können Sie je Objekttyp hinzufügen.',
  ownDescription:
    'Legen Sie Standards für diesen Agenten fest und fügen Sie Ausnahmen je Objekttyp hinzu.',
  columnAction: 'Aktion',
  columnDefault: 'Standardberechtigung',
  kindRead: 'Lesen',
  kindWrite: 'Schreiben',
  kindSend: 'Senden',
  kindDelete: 'Löschen',
  stateAllow: 'Erlauben',
  stateAsk: 'Fragen',
  stateDeny: 'Ablehnen',
  exceptionCount: {
    one: '{{count}} Ausnahme',
    other: '{{count}} Ausnahmen',
  },
  exceptionsTitle: 'Ausnahmen für {{kind}}',
  addException: 'Ausnahme hinzufügen',
  searchEntities: 'Objekttypen suchen',
  noEntityMatches: 'Keine passenden Objekttypen',
  othersFollowDefault: {
    one: 'Der andere Objekttyp folgt dem Standard für {{kind}}.',
    other:
      'Die anderen {{count}} Objekttypen folgen dem Standard für {{kind}}.',
  },
  allExcepted: 'Jeder Objekttyp hat eine eigene Einstellung für {{kind}}.',
  noEntities: 'Kein Objekttyp hat Aktionen für {{kind}}.',
  defaultLabel: 'Standardberechtigung für {{kind}}',
  exceptionLabel: '{{entity}}: Berechtigung für {{kind}}',
  methodException: '{{entity}} · {{method}}',
  useAnother: 'Berechtigungen eines anderen Agenten verwenden',
  setOwn: 'Eigene Berechtigungen festlegen',
  permissionSource: 'Woher die Berechtigungen dieses Agenten stammen',
  followsNote:
    'Dieser Agent übernimmt automatisch jede Änderung an den Berechtigungen von <h>@{{tag}}</h>.',
  pickAgentNote:
    'Wählen Sie den Agenten, dessen Berechtigungen dieser Agent übernimmt.',
  useSameAs: 'Gleiche Berechtigungen wie',
  setAgent: 'Agent festlegen',
  chooseAgent: 'Agent auswählen',
  sharedWith: {
    one: 'Änderungen gelten auch für {{agents}}, da dieser Agent dieselben Berechtigungen verwendet.',
    other:
      'Änderungen gelten auch für {{agents}}, da diese Agenten dieselben Berechtigungen verwenden.',
  },
  backToConversation: 'Zurück zur Unterhaltung',
  loading: 'Berechtigungen werden geladen…',
  loadFailed: 'Diese Berechtigungen konnten nicht geladen werden.',
  retry: 'Erneut versuchen',
  saveFailed: 'Die Berechtigung konnte nicht gespeichert werden',
  needsPerson:
    'Nur Sie selbst können diese Berechtigungen in Ihrer eigenen Sitzung ändern.',
  unknownTarget:
    'Dieser Objekttyp ist nicht mehr im SDK enthalten. Aktualisieren Sie die Seite und versuchen Sie es erneut.',
  chooseFailed:
    'Die Quelle der Berechtigungen dieses Agenten konnte nicht geändert werden',
  newAgentSaveFailed:
    'Der Agent wurde erstellt, seine Berechtigungen konnten aber nicht gespeichert werden. Legen Sie sie über die Schaltfläche „Berechtigungen“ fest.',
} satisfies NonNullable<PartialDictionary['agentPermissions']>;
