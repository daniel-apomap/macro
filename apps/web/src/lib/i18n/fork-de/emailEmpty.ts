import type { PartialDictionary } from '../dictionary';

export default {
  importantTitle: 'Posteingang leer',
  importantDescription:
    'Sie sind auf dem neuesten Stand. Neue E-Mails erscheinen hier, sobald sie eintreffen.',
  noiseTitle: 'Kein Rauschen',
  noiseDescription:
    'E-Mails mit niedriger Priorität wie Newsletter und Benachrichtigungen sammeln sich hier. Derzeit gibt es nichts zu erledigen.',
  favoritesTitle: 'Keine favorisierten E-Mails',
  favoritesDescription:
    'Markieren Sie eine E-Mail, um sie hier schnell wiederzufinden.',
  sentTitle: 'Keine gesendeten E-Mails',
  sentDescription: 'E-Mails, die Sie senden, erscheinen hier.',
  scheduledTitle: 'Keine geplanten E-Mails',
  scheduledDescription: 'E-Mails, deren Versand Sie planen, erscheinen hier.',
  remindersTitle: 'Keine E-Mail-Erinnerungen',
  remindersDescription:
    'Verwenden Sie „Erinnern“ bei einer E-Mail, um später darauf zurückzukommen.',
  calendarTitle: 'Keine Kalender-E-Mails',
  calendarDescription:
    'Einladungen und Terminaktualisierungen erscheinen hier.',
  draftsTitle: 'Keine Entwürfe',
  draftsDescription:
    'E-Mails, die Sie begonnen, aber nicht gesendet haben, erscheinen hier.',
  sharedTitle: 'Keine geteilten E-Mails',
  sharedDescription:
    'Threads, die Teammitglieder mit Ihnen teilen, erscheinen hier.',
  archivedTitle: 'Keine archivierten E-Mails',
  archivedDescription: 'E-Mails, die Sie archivieren, erscheinen hier.',
  focusTitle: 'Sie sind auf dem neuesten Stand',
  focusDescription: {
    one: 'Beachtenswerte E-Mails des letzten Tages erscheinen hier.',
    other: 'Beachtenswerte E-Mails der letzten {{count}} Tage erscheinen hier.',
  },
  spamTitle: 'Kein Spam',
  spamDescription:
    'E-Mails, die in Ihren verbundenen Postfächern als Spam oder Junk markiert sind, erscheinen hier.',
  trashTitle: 'Der Papierkorb ist leer',
  trashDescription:
    'Gelöschte E-Mails aus Ihren verbundenen Postfächern erscheinen hier, bis sie endgültig entfernt werden.',
  allTitle: 'Noch keine E-Mails',
  allDescription:
    'Alles in Ihrem Posteingang erscheint hier, sobald es eintrifft.',
  seeRestOfInbox: 'Restlichen Posteingang anzeigen',
  noInboxesSelected: 'Keine Postfächer ausgewählt',
  noInboxesSelectedDescription:
    'Wählen Sie mindestens ein Postfach aus, um seine E-Mails zu sehen.',
  showAllInboxes: 'Alle Postfächer anzeigen',
  searchDoesNotReach: 'Die Suche umfasst {{folder}} nicht',
  openFolder: '{{folder}} öffnen',
  noResultsIn: 'Keine Treffer für „{{search}}“ in {{view}}',
  noResults: 'Keine Treffer für „{{search}}“',
  noResultsInDescription:
    'Entfernen Sie den Filter, um alle E-Mails zu durchsuchen, oder versuchen Sie eine andere Suchanfrage.',
  noResultsDescription:
    'Die Suche umfasst Betreffzeilen, Absender und Nachrichteninhalte aller E-Mails außer Spam und Papierkorb. Versuchen Sie eine andere Suchanfrage.',
  noFilterMatches: 'Keine E-Mails entsprechen den Filtern',
  noFilterMatchesDescription:
    'Passen Sie Ihre Filter an oder löschen Sie sie, um mehr Ergebnisse zu sehen.',
  readReceiptsTitle: 'Keine aktuellen Lesebestätigungen',
  readReceiptsDescription:
    'Hier erscheinen neue Bildaufrufe aus Ihren gesendeten E-Mails mit Nachverfolgung. Bilder können auch automatisch geladen werden.',
} satisfies NonNullable<PartialDictionary['emailEmpty']>;
