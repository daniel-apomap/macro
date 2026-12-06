import type { PartialDictionary } from '../dictionary';

export default {
  featuredResults: 'Empfohlene Ergebnisse',
  bestMatches: 'Beste Treffer',
  moreResults: 'Weitere Ergebnisse',
  searching: 'Suche läuft…',
  loadingMore: 'Weitere Ergebnisse werden geladen…',
  findUnavailable: 'Nicht verfügbar',
  searchFurther: 'Keine Treffer auf den nächsten Seiten. Weitersuchen',
  moreChats: {
    one: '{{count}} weiterer Chat',
    other: '{{count}} weitere Chats',
  },
  noResultsFor: 'Keine Treffer für „{{query}}“',
  documentation: 'Dokumentation',
  noResultsHint:
    'Durchsuchen Sie Nachrichten, Dokumente, Aufgaben und mehr. Versuchen Sie einen anderen Suchbegriff oder schränken Sie die Suche weniger stark ein.',
  waitsLeftOut:
    'Ein Minuszeichen schließt den folgenden Begriff aus. Geben Sie einen Begriff ein, nach dem Sie suchen möchten.',
  waitsSender: 'Geben Sie für die Absendersuche einen Suchbegriff ein.',
  waitsUnfinished:
    'Vervollständigen Sie den Filter oder geben Sie einen Suchbegriff ein.',
  noTagNamed: 'Kein Tag mit dem Namen „{{name}}“.',
  noChannelNamed: 'Kein Kanal mit dem Namen „{{name}}“.',
  noInboxNamed: 'Kein Postfach mit dem Namen „{{name}}“.',
  noPersonNamed: 'Keine Person mit dem Namen „{{name}}“.',
  notAnAddress: '„{{name}}“ ist keine E-Mail-Adresse.',
  didYouMean: 'Meinten Sie „{{name}}“?',
  myFiles: 'Meine Dateien',
  sharedWithMe: 'Mit mir geteilt',
  showMatches: {
    one: '{{count}} Treffer anzeigen',
    other: '{{count}} Treffer anzeigen',
  },
  moreMatches: {
    one: '{{count}} weiteren Treffer anzeigen',
    other: '{{count}} weitere Treffer anzeigen',
  },
  clearSearch: 'Suche löschen',
  goToResults: 'Zu den Ergebnissen',
  operatorsApart:
    '„{{first}}“ und „{{second}}“ finden verschiedene Arten von Elementen.',
  noChannelOrLabelNamed: 'Kein Kanal oder Label namens „{{name}}“.',
  unsearchedFolder: 'Die Suche umfasst {{folder}} nicht',
  openFolder: '{{folder}} öffnen',
} satisfies NonNullable<PartialDictionary['searchResults']>;
