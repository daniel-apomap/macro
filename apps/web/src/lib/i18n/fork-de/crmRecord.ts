import type { PartialDictionary } from '../dictionary';

export default {
  logoUpdated: 'Firmenlogo aktualisiert',
  changeLogo: 'Firmenlogo ändern',
  uploadLogo: 'Logo hochladen',
  replaceLogo: 'Logo ersetzen',
  resetLogo: 'Auf automatisch zurücksetzen',
  logoFailed:
    'Firmenlogo konnte nicht aktualisiert werden. Versuchen Sie es erneut.',
  logoFormat:
    'Wählen Sie ein PNG-, JPG-, WebP- oder GIF-Bild mit höchstens 2 MiB',
  teamVisibility: 'Team',
  emailBlocked: 'E-Mail blockiert',
  sharedWithAdmins:
    'Teamadministratoren und Inhaber können archivierte Einträge öffnen',
  emailTeam: 'E-Mail an das Team',
  email: 'E-Mail',
  addTask: 'Aufgabe hinzufügen',
  task: 'Aufgabe',
  sharing: 'Freigabe',
  share: 'Teilen',
  shareTooltip: 'An einen Kanal oder als Direktnachricht senden',
  sharedWith: 'Geteilt mit',
  sharedWithTeam: 'Alle in Ihrem Team, die das CRM nutzen können',
  shareSendsCompany:
    'Beim Teilen wird dieses Unternehmen als Anhang an einen Kanal oder eine Person gesendet. Wer es öffnen kann, ändert sich dadurch nicht.',
  shareSendsContact:
    'Beim Teilen wird diese Person als Anhang an einen Kanal oder eine Person gesendet. Wer sie öffnen kann, ändert sich dadurch nicht.',
  recentEmails: 'Neueste E-Mails',
  emailsArchivedContact: 'Ausgeblendet, solange diese Person archiviert ist.',
  emailsArchivedCompany:
    'Ausgeblendet, solange dieses Unternehmen archiviert ist.',
  viewAll: 'Alle anzeigen',
  noContactsToEmail:
    'Fügen Sie eine Person hinzu, um dem Team eine E-Mail zu senden',
  noEmailAddress: 'Fügen Sie zuerst eine E-Mail-Adresse hinzu',
  privateVisibility: 'Nur ich',
  privateToYou: 'Nur Sie sehen diesen Datensatz',
  privacyMenu: 'Wer kann das sehen',
  privacyLabel: 'Wer kann das sehen:',
  privacyChoice: 'Wer kann das sehen: {{choice}}',
  privacyLoading: 'Sichtbarkeit wird geladen',
  privacyLoadFailed: 'Laden fehlgeschlagen. Erneut versuchen',
  privacyInherited: 'Das Unternehmen dieser Person bestimmt, wer sie sieht',
  privacySharedWithOthers:
    'Zu diesem Datensatz gehören E-Mails oder private Personen anderer Teammitglieder',
  privacyNotYours:
    'Nur wer diesen Datensatz hinzugefügt hat oder aus wessen E-Mails er stammt, kann ihn privat machen',
  privacyUnavailable: 'Private Datensätze sind für Sie nicht verfügbar',
  privacyBusy: 'Eine andere Änderung läuft gerade. Versuchen Sie es erneut.',
  privacyUnchecked:
    'Es konnte nicht geprüft werden, ob private Datensätze verfügbar sind. Versuchen Sie es erneut.',
  privacyFailed: 'Die Sichtbarkeit konnte nicht geändert werden',
  privateCompany: 'Privat',
  moveUnderPrivateTitle: 'Diese Person privat machen?',
  moveUnderPrivateBody:
    'Dieses Unternehmen ist privat. Nach dem Verschieben sehen nur Sie diese Person.',
  moveUnderPrivate: 'Verschieben',
  moveToTeamTitle: 'Diese Person mit Ihrem Team teilen?',
  moveToTeamBody: 'Nach dem Verschieben sieht Ihr Team diese Person.',
  removeSharesWithTeam: 'Nach dem Entfernen sieht Ihr Team diese Person.',
  emails: 'E-Mails',
  companyLoadFailed: 'Dieses Unternehmen konnte nicht geladen werden.',
  contactLoadFailed: 'Dieser Kontakt konnte nicht geladen werden.',
  goBack: 'Zurück',
  backToView: 'Zurück zur Ansicht',
  backToCompanies: 'Zurück zu Unternehmen',
  backToPeople: 'Zurück zu Personen',
  archive: 'Archivieren',
  restore: 'Wiederherstellen',
  delete: 'Löschen',
  deletePermission:
    'Bitten Sie jemanden mit Admin- oder Inhaberrolle im Team, diesen Datensatz zu löschen.',
  deletePermissionOwner:
    'Bitten Sie jemanden mit Inhaberrolle im Team, diesen Datensatz zu löschen.',
  archivePermission:
    'Bitten Sie jemanden mit Admin- oder Inhaberrolle im Team, diesen Datensatz zu archivieren oder wiederherzustellen.',
  archiveCompanyTitle: 'Unternehmen archivieren?',
  archiveContactTitle: 'Person archivieren?',
  restoreCompanyTitle: 'Unternehmen wiederherstellen?',
  restoreContactTitle: 'Person wiederherstellen?',
  archiveCompaniesTitle: {
    one: '{{count}} Unternehmen archivieren?',
    other: '{{count}} Unternehmen archivieren?',
  },
  archivePeopleTitle: {
    one: '{{count}} Person archivieren?',
    other: '{{count}} Personen archivieren?',
  },
  restoreCompaniesTitle: {
    one: '{{count}} Unternehmen wiederherstellen?',
    other: '{{count}} Unternehmen wiederherstellen?',
  },
  restorePeopleTitle: {
    one: '{{count}} Person wiederherstellen?',
    other: '{{count}} Personen wiederherstellen?',
  },
  restoreCompanyFirst: 'Zuerst das Unternehmen wiederherstellen',
  openCompany: 'Unternehmen öffnen',
  archiveCompanyBody:
    '{{name}} für Ihr Team archivieren. Der Datensatz und sein Verlauf bleiben erhalten, und Sie können ihn später wiederherstellen. Alle zugehörigen Personen werden ebenfalls archiviert, und die E-Mail-Synchronisierung des Teams wird ausgeschaltet.',
  archiveContactBody:
    '{{name}} für Ihr Team archivieren. Der Datensatz und sein Verlauf bleiben erhalten, und Sie können ihn später wiederherstellen.',
  restoreCompanyBody:
    '{{name}} wieder in den sichtbaren CRM-Listen Ihres Teams anzeigen. Alle zugehörigen Personen werden ebenfalls wiederhergestellt, auch einzeln archivierte. Die E-Mail-Synchronisierung läuft weiter, sofern keine Domain des Unternehmens für das Team blockiert ist.',
  restoreContactBody:
    '{{name}} wieder in den sichtbaren CRM-Listen Ihres Teams anzeigen.',
  archiveCompaniesBody:
    'Für Ihr Team archivieren. Die Datensätze und ihr Verlauf bleiben erhalten, und Sie können sie später wiederherstellen. Alle zugehörigen Personen werden ebenfalls archiviert, und die E-Mail-Synchronisierung des Teams wird ausgeschaltet.',
  archivePeopleBody:
    'Für Ihr Team archivieren. Die Datensätze und ihr Verlauf bleiben erhalten, und Sie können sie später wiederherstellen.',
  restoreCompaniesBody:
    'Wieder in den sichtbaren CRM-Listen Ihres Teams anzeigen. Alle zugehörigen Personen werden ebenfalls wiederhergestellt, auch einzeln archivierte. Die E-Mail-Synchronisierung läuft weiter, sofern keine Domain des Unternehmens für das Team blockiert ist.',
  restorePeopleBody:
    'Wieder in den sichtbaren CRM-Listen Ihres Teams anzeigen. Personen, die mit ihrem Unternehmen archiviert wurden, bleiben archiviert, bis es wiederhergestellt wird.',
  restoreWithCompanyCount: {
    one: '{{count}} Person ist mit ihrem Unternehmen archiviert. Stellen Sie zuerst das Unternehmen wieder her.',
    other:
      '{{count}} Personen sind mit ihren Unternehmen archiviert. Stellen Sie zuerst die Unternehmen wieder her.',
  },
  restoreWithCompany:
    'Diese Person ist mit ihrem Unternehmen archiviert. Öffnen Sie das Unternehmen, um es mit allen zugehörigen Personen wiederherzustellen. Die E-Mail-Synchronisierung läuft weiter, sofern keine Domain des Unternehmens für das Team blockiert ist.',
  visibilitySaveFailed:
    'Die Änderung konnte nicht gespeichert werden. Versuchen Sie es erneut oder brechen Sie ab.',
  visibilityRecordsFailed: {
    one: '{{count}} Datensatz konnte nicht gespeichert werden. Versuchen Sie es erneut oder brechen Sie ab.',
    other:
      '{{count}} Datensätze konnten nicht gespeichert werden. Versuchen Sie es erneut oder brechen Sie ab.',
  },
  restoreFailed: 'Wiederherstellen fehlgeschlagen. Versuchen Sie es erneut.',
  updateCompanyFailed: 'Das Unternehmen konnte nicht aktualisiert werden',
  updateContactFailed: 'Die Person konnte nicht aktualisiert werden',
  archived: 'Archiviert',
  archivedDetails: 'Archiviert – Details',
  archivedCompanyNote:
    'In den sichtbaren CRM-Listen und der Suche ausgeblendet. Datensätze und Verlauf bleiben erhalten. Die E-Mail-Synchronisierung ist aus.',
  archivedContactNote:
    'Unter Personen, im Team des Unternehmens und in der CRM-Suche ausgeblendet. Verlauf und Diskussion bleiben erhalten.',
  archivedWithCompanyNote:
    'Mit dem Unternehmen archiviert. Stellen Sie zuerst das Unternehmen wieder her. Datensatz, Verlauf und Diskussion bleiben erhalten.',
  retryCompanyCheck: 'Unternehmen erneut prüfen',
  lastInteracted: 'Letzter Kontakt {{when}}',
  newEmail: 'Neue E-Mail',
  emailImportance: 'Wichtigkeit der E-Mails',
  importanceSignal: 'Signal',
  importanceAll: 'Alle',
  emailInboxes: 'Postfächer',
  inboxTeam: 'Team',
  inboxMe: 'Ich',
  noCompanyEmails: 'Noch keine E-Mails mit diesem Unternehmen.',
  noCompanySignalEmails: 'Noch keine Signal-E-Mails mit diesem Unternehmen.',
  noCompanyEmailsInInbox:
    'Keine E-Mails mit diesem Unternehmen in Ihrem Postfach.',
  noCompanySignalEmailsInInbox:
    'Keine Signal-E-Mails mit diesem Unternehmen in Ihrem Postfach.',
  companyEmailSyncOff:
    'Die E-Mail-Synchronisierung ist für dieses Unternehmen ausgeschaltet.',
  companyEmailsArchived:
    'E-Mails sind ausgeblendet, solange dieses Unternehmen archiviert ist.',
  companyEmailsSource:
    'Hier erscheinen E-Mails mit den Domains des Unternehmens sowie E-Mails, die mit ihm oder seinen Personen verknüpft sind.',
  noContactEmails: 'Noch keine E-Mails mit dieser Person.',
  noContactSignalEmails: 'Noch keine Signal-E-Mails mit dieser Person.',
  noContactEmailsInInbox: 'Keine E-Mails mit dieser Person in Ihrem Postfach.',
  noContactSignalEmailsInInbox:
    'Keine Signal-E-Mails mit dieser Person in Ihrem Postfach.',
  contactEmailSyncOff:
    'Die E-Mail-Synchronisierung ist für das Unternehmen dieser Person ausgeschaltet.',
  contactEmailsArchived:
    'E-Mails sind ausgeblendet, solange diese Person archiviert ist.',
  contactEmailsSource:
    'Hier erscheinen E-Mails mit den Adressen dieser Person sowie E-Mails, die mit ihr verknüpft sind.',
} satisfies NonNullable<PartialDictionary['crmRecord']>;
