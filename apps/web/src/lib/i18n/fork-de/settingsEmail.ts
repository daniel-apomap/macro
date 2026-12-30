import type { PartialDictionary } from '../dictionary';

export default {
  displayOptions: 'Anzeigeoptionen',
  displayOptionsDescription:
    'Passen Sie die Darstellung Ihrer E-Mail-Liste und Threads an.',
  behavior: 'Verhalten',
  markReadOnOpen: 'Beim Öffnen als gelesen markieren',
  rowStyle: 'Zeilendarstellung',
  minimalist: 'Minimalistisch',
  classic: 'Klassisch',
  rowStyleDescription:
    'Die klassische Ansicht trennt Zeilen durch Linien, zeigt ungelesene E-Mails in Fettschrift und blendet das Auswahlkästchen immer ein.',
  previewUnreadSender: 'Avery Stone',
  previewUnreadSubject: 'Vertragsänderungen für Freitag',
  previewUnreadSnippet:
    'Hier sind die besprochenen Änderungen farblich markiert.',
  previewReadSender: 'Casey Moore',
  previewReadSubject: 'Notizen vom Teamtreffen',
  previewReadSnippet:
    'Vielen Dank an alle. Hier sind unsere Beschlüsse im Überblick.',
  pageDescription:
    'Verwalten Sie Ihre Postfächer und die Signatur für jedes Konto.',
  accounts: 'Konten',
  accountsDescription:
    'Verbinden Sie E-Mail-Konten und verwalten Sie deren Synchronisierung mit Macro.',
  loadingAccounts: 'Konten werden geladen…',
  signatures: 'Signaturen',
  signaturesDescription:
    'Erstellen Sie eine Signatur für jedes E-Mail-Konto und prüfen Sie sie in der Vorschau.',
  loadingSignatures: 'Signaturen werden geladen…',
  readReceipts: 'Lesebestätigungen',
  readReceiptsDescription: 'Sehen Sie, wann Empfänger Ihre Nachrichten öffnen.',
  relatedSettings: 'Weitere Einstellungen',
  emailNotifications: 'E-Mail-Benachrichtigungen',
  emailNotificationsDescription:
    'Wählen Sie, welche Hinweise und Übersichten Sie per E-Mail erhalten.',
  calendars: 'Kalender',
  calendarsDescription: 'Verwalten Sie die Kalender Ihrer E-Mail-Konten.',
  manageNotifications: 'Benachrichtigungen verwalten',
  manageCalendars: 'Kalender verwalten',
  signaturesUnavailable: 'Signaturen konnten nicht geladen werden',
  connectForSignature:
    'Verbinden Sie oben ein E-Mail-Konto, um eine Signatur hinzuzufügen.',
  loadingSignature: 'Signatur wird geladen…',
  accountsUnavailable: 'Konten konnten nicht geladen werden',
  connectForReadReceipts:
    'Verbinden Sie oben ein E-Mail-Konto, um Lesebestätigungen zu nutzen.',
  readReceiptsFor: 'Lesebestätigungen für {{email}}',
  readReceiptsFailed: 'Lesebestätigungen konnten nicht aktualisiert werden.',
  outlookUnavailable:
    'Neue Outlook-Verbindungen sind vorübergehend nicht verfügbar.',
  inboxRemoved: 'Postfach entfernt',
  inboxRemoveFailed:
    'Postfach konnte nicht entfernt werden. Versuchen Sie es erneut.',
  syncInProgress: 'Synchronisierung läuft bereits',
  syncStarted: 'Erneute Synchronisierung gestartet',
  syncFailed: 'Synchronisierung konnte nicht erneut gestartet werden',
  connectAnotherGoogle: 'Weiteres Google-Workspace-Konto verbinden',
  connectGoogle: 'Google-Workspace-Konto verbinden',
  connectGoogleDescription:
    'Synchronisieren Sie ein Postfach von Gmail oder Google Workspace mit Macro.',
  connect: 'Verbinden',
  connectOutlook: 'Outlook-Konto verbinden',
  connectOutlookDescription:
    'Synchronisieren Sie ein Postfach von Outlook.com oder Microsoft 365 mit Macro.',
  removeInbox: 'Postfach entfernen',
  upToDate: 'Aktuell',
  syncError: 'Fehler bei der Synchronisierung',
  reconnectToSync: 'Erneut verbinden, um die Synchronisierung fortzusetzen',
  noOutlookMailbox: 'Kein Outlook-Postfach für dieses Konto',
  disabled: 'Deaktiviert',
  unknownStatus: 'Unbekannter Synchronisierungsstatus',
  backfilling: 'Ältere Nachrichten werden synchronisiert…',
  primary: 'Primär',
  shared: 'Geteilt',
  syncDisabled: 'Synchronisierung deaktiviert',
  enable: 'Aktivieren',
  reconnect: 'Erneut verbinden',
  enableCalendar: 'Kalender aktivieren',
  disableCalendar: 'Kalender deaktivieren',
  forceSync: 'Synchronisierung erzwingen',
  reconnectAccount: '{{email}} erneut verbinden',
  enableCalendarFor: 'Kalender für {{email}} aktivieren',
  disableCalendarFor: 'Kalender für {{email}} deaktivieren',
  forceSyncFor: 'Synchronisierung für {{email}} erzwingen',
  removeAccount: '{{email}} entfernen',
  signatureSaveFailed:
    'Signatur konnte nicht gespeichert werden. Versuchen Sie es erneut.',
  signatureImagesFailed:
    'Bilder konnten nicht gespeichert werden. Geben Sie im HTML erreichbare Bild-URLs an oder nutzen Sie im Rich-Text-Modus die Bildschaltfläche.',
  signatureSaved: 'Signatur gespeichert',
  signatureRemoved: 'Signatur entfernt',
  signatureSettingFailed: 'Einstellung konnte nicht aktualisiert werden.',
  signatureRemoveFailed:
    'Signatur konnte nicht entfernt werden. Versuchen Sie es erneut.',
  signatureImported: 'Signatur aus Gmail importiert',
  signatureNotFound: 'Keine Signatur in Gmail gefunden',
  signatureImportImagesFailed:
    'Bilder aus der Gmail-Signatur konnten nicht importiert werden. Geben Sie im HTML erreichbare Bild-URLs an oder nutzen Sie im Rich-Text-Modus die Bildschaltfläche.',
  signatureImportFailed:
    'Signatur konnte nicht importiert werden. Versuchen Sie es erneut.',
  signatureSharedInbox:
    'Geteiltes Postfach. Die Signatur wird an alle neuen E-Mails dieses Kontos angehängt.',
  signatureAutomatic:
    'Wird automatisch an neue E-Mails dieses Kontos angehängt.',
  importSignature: 'Aus Gmail importieren',
  signatureReplies: 'Bei Antworten und Weiterleitungen anhängen',
  clearSignature: 'Signatur löschen',
  saveSignature: 'Signatur speichern',
  noSignature: 'Keine Signatur gespeichert.',
  signatureStart: 'Schreiben Sie im Rich-Text-Modus oder fügen Sie HTML ein.',
  signatureDesktop: 'Bearbeiten Sie Ihre Signatur am Computer.',
  signaturePreviewFor: 'Signaturvorschau für {{email}}',
  signatureViewsFor: 'Signaturansichten für {{email}}',
  signatureFor: 'Signatur für {{email}}',
  signatureHtmlFor: 'Signatur-HTML für {{email}}',
  signaturePreview: 'Vorschau',
  signatureRichText: 'Rich-Text',
  signatureHtmlHelp:
    'Fügen Sie den HTML-Code Ihrer Signatur ein oder bearbeiten Sie ihn, um das Layout zu erhalten. Prüfen Sie vor dem Speichern die Vorschau.',
  signatureConvert: 'In Rich-Text umwandeln?',
  signatureConvertBody:
    'Diese Signatur verwendet eigenes HTML. Im Rich-Text-Modus können sich Layout, Tabellen und Abstände ändern. Nutzen Sie HTML, um die Formatierung beizubehalten. Ihre gespeicherte Signatur bleibt bis zum Speichern unverändert.',
  signatureContinue: 'Weiter zum Rich-Text-Modus',
  signatureReplace: 'Durch eingefügte Signatur ersetzen?',
  signatureReplaceBody:
    'Diese Signatur hat ein eigenes Layout. Behalten Sie die HTML-Formatierung bei und prüfen Sie die Vorschau vor dem Speichern.',
  signatureUsePasted: 'Eingefügte Signatur verwenden',
  signatureUploadFailed: 'Bild konnte nicht hochgeladen werden',
  signaturePlaceholder: 'Signatur hinzufügen…',
  signatureEditorLabel: 'E-Mail-Signatur',
  signatureFont: 'Schriftart',
  signatureSize: 'Größe',
  signatureFontSize: 'Schriftgröße',
  signatureBold: 'Fett',
  signatureItalic: 'Kursiv',
  signatureUnderline: 'Unterstrichen',
  signatureTextColor: 'Textfarbe',
  signatureHighlightColor: 'Hervorhebungsfarbe',
  signatureNumberedList: 'Nummerierte Liste',
  signatureBulletedList: 'Aufzählung',
  signatureLink: 'Link',
  signatureImage: 'Bild',
  signatureClearFormatting: 'Formatierung entfernen',
  operationCreateLabel: 'Label „{{label}}“ erstellen',
  operationDeleteLabel: 'Label „{{label}}“ löschen',
  operationWaitingRetry:
    'Wartet auf erneuten Versuch. Prüfen Sie, ob das Postfach verbunden ist und die Änderung zulässt.',
  operationWaiting: 'Wartet auf Bestätigung des Postfachs.',
  removeSharedDescription:
    'Zugriff auf {{email}} entfernen? Das Postfach und seine Daten bleiben beim Eigentümer.',
  removeOwnDescription:
    '{{email}} entfernen? Dabei werden alle zugehörigen E-Mail-Daten aus Macro gelöscht. Das lässt sich nicht rückgängig machen.',
  removeLastDescription:
    '{{email}} entfernen? Niemand sonst hat darauf Zugriff. Dabei werden alle zugehörigen E-Mail-Daten aus Macro gelöscht. Das lässt sich nicht rückgängig machen.',
  etaSeconds: 'Noch ca. {{seconds}} s',
  etaMinutes: 'Noch ca. {{minutes}} Min.',
  etaHours: 'Noch ca. {{hours}} Std.',
  etaHoursMinutes: 'Noch ca. {{hours}} Std. {{minutes}} Min.',
  backfillProgress: {
    one: '{{completed}} von {{count}} Konversation',
    other: '{{completed}} von {{count}} Konversationen',
  },
  blockSender: '{{sender}} blockieren',
  unblockSender: 'Blockierung für {{sender}} aufheben',
  connectImap: 'IMAP-Postfach verbinden',
  connectImapDescription:
    'Eingehende E-Mails per IMAP lesen und per SMTP senden.',
  draftReplyModel: 'Modell für Antwortentwürfe',
  draftFocusAhead: 'Antworten auf Fokus-E-Mails vorab entwerfen',
  aheadDraftModel: 'Modell für Vorabentwürfe',
  freeModel: 'Kostenloses Modell',
  draftSettingsFailed:
    'Die Entwurfseinstellungen konnten nicht aktualisiert werden.',
  threadOrder: 'Reihenfolge im Thread',
  oldestFirst: 'Älteste zuerst',
  recentFirst: 'Neueste zuerst',
} satisfies NonNullable<PartialDictionary['settingsEmail']>;
