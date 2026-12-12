import type { PartialDictionary } from '../dictionary';

export default {
  addSidebarTask: 'Aufgabe hinzufügen',
  searchSidebarTasks: 'Aufgaben suchen',
  removeSidebarTask: '„{{title}}“ aus der Liste entfernen',
  noSidebarTasks: 'Keine Aufgaben in dieser Liste',
  noSidebarTaskMatches: 'Keine passenden Aufgaben',
  loadingTeamTimeOff: 'Abwesenheiten im Team werden geladen',
  customReminderAmount: 'Zeit vor dem Termin',
  customReminderUnit: 'Zeiteinheit der Erinnerung',
  reopen: 'Wieder öffnen',
  reminderUnitMinutes: 'Minuten',
  reminderUnitHours: 'Stunden',
  reminderUnitDays: 'Tage',
  googleMeet: 'Google Meet',
  microsoftTeams: 'Microsoft Teams',
  timeLockCancelled: 'Abgesagte Termine können nicht verschoben werden',
  timeLockReadOnly: 'Dieser Kalender ist schreibgeschützt',
  timeLockOrganizerOnly: 'Nur der Organisator kann diesen Termin verschieben',
  timeLockRepeating: 'Serientermine lassen sich nicht durch Ziehen verschieben',
  timeLockOpenEvent: 'Öffnen Sie den Termin, um die Uhrzeit zu ändern',
  attendeeNeedsAction: 'Antwort ausstehend',
  openDayView: 'Tagesansicht öffnen',
  recurrenceScopeReason:
    'Die Wiederholungsregel gilt für alle Termine. Wählen Sie „Alle Termine“, um sie zu ändern.',
  guestPolicyScopeReason:
    'Die Gästeberechtigungen gelten für alle Termine. Wählen Sie „Alle Termine“, um sie zu ändern.',
  connectCalendar: 'Kalender verknüpfen',
  backToCalendar: 'Zurück zum Kalender',
  applyChangesTo: 'Änderungen anwenden auf',
  addNotification: 'Benachrichtigung hinzufügen',
  visibilityUnavailable: 'Sichtbarkeit für einen Einzeltermin nicht verfügbar',
  connectYourCalendar: 'Kalender verbinden',
  connectForBookingLink:
    'Verbinden Sie ein Google- oder Microsoft-Konto, um Ihren Buchungslink zu erhalten.',
  taskDropChoice: 'Auf diese Zeit setzen',
  taskDropPlan: 'Zeit einplanen',
  taskDropDue: 'Fälligkeitsdatum',
  taskDropDueWas: 'War fällig am {{date}}',
  taskDropUnavailable:
    'Diese Aufgabe konnte nicht geladen werden. Versuchen Sie es erneut',
  setDueDate: 'Fälligkeitsdatum festlegen',
  untitledTask: 'Unbenannte Aufgabe',
  removeSession: 'Entfernen',
  logSession: '{{length}} erfassen',
  sessionSaveFailed: 'Ihre geplante Zeit konnte nicht geändert werden',
  caldavCalendar: 'Kalender (CalDAV)',
  caldavCredentialsRejected:
    'Die Kalendersynchronisierung für {{address}} wurde beendet: Der Anbieter hat das Kalenderpasswort abgelehnt. Bitten Sie die Administration Ihres Arbeitsbereichs, es unter „Mitarbeitende“ zu aktualisieren.',
  managedAccount: 'Verwaltet',
  syncStopped: 'Synchronisierung beendet',
  invitationDeliveryFailed:
    'Einige Kalender-E-Mails zu diesem Termin wurden nicht zugestellt.',
  invitationRetryFailed:
    'Die Kalender-E-Mails konnten nicht erneut gesendet werden',
} satisfies NonNullable<PartialDictionary['calendar']>;
