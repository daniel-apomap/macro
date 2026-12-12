import type { PartialDictionary } from '../dictionary';

export default {
  taskBlocked: 'Blockiert',
  taskStatusNotStarted: 'Nicht begonnen',
  taskStatusInProgress: 'In Bearbeitung',
  taskStatusInReview: 'In Prüfung',
  taskStatusCompleted: 'Abgeschlossen',
  taskStatusCanceled: 'Abgebrochen',
  taskStatusIconLabel: 'Aufgabe: {{status}}',
  taskBlockedStatusIconLabel: 'Aufgabe: {{status}}, {{blocked}}',
  taskBlockedCompletion: 'Aufgabe ist blockiert',
  taskBlockedBy: 'Blockiert durch',
  taskBlocking: 'Blockiert folgende Aufgaben',
  taskDependencyEditDeniedError:
    'Sie benötigen Bearbeitungsrechte für „{{name}}“, um diese Abhängigkeit zu ändern.',
  taskDependencyAccessDeniedError:
    'Sie müssen die blockierte Aufgabe bearbeiten und die blockierende Aufgabe ansehen dürfen.',
  taskDependencyCycleError:
    'Diese Aufgaben blockieren sich bereits gegenseitig',
  taskDependencySelfError: 'Eine Aufgabe kann sich nicht selbst blockieren.',
  taskDependenciesGallery: 'Aufgabenabhängigkeiten',
  taskDependencyCount: {
    one: '{{count}} Aufgabe',
    other: '{{count}} Aufgaben',
  },
  taskRemoveBlocker: 'Blockierende Aufgabe entfernen',
  taskSearchBlockers: 'Blockiert durch…',
  taskSearchDependents: 'Blockiert folgende Aufgaben…',
  taskAddDependency: 'Hinzufügen',
  taskLoading: 'Aufgabe wird geladen…',
  taskUnavailable: 'Aufgabe nicht verfügbar',
  taskUntitled: 'Unbenannte Aufgabe',
  taskDependenciesFailed: 'Aufgabenabhängigkeiten konnten nicht geladen werden',
  taskDependencyLoadFailed: 'Laden fehlgeschlagen',
  taskBlockedByLoadFailedTooltip:
    'Blockierende Aufgaben konnten nicht geladen werden. Klicken Sie hier, um es erneut zu versuchen.',
  taskBlockingLoadFailedTooltip:
    'Blockierte Aufgaben konnten nicht geladen werden. Klicken Sie hier, um es erneut zu versuchen.',
  taskDependencyRetry: 'Erneut versuchen',
  taskOpenBlocker: 'Blockierende Aufgabe öffnen',
  taskViewBlockers: 'Blockierende Aufgaben anzeigen',
  notSpam: 'Kein Spam',
  restoreEmail: 'Wiederherstellen',
  toastEmailRestoreRequested: 'Wiederherstellung angefordert',
  toastEmailRestoreFailed: {
    one: '{{count}} E-Mail konnte nicht wiederhergestellt werden. Versuchen Sie es erneut.',
    other:
      '{{count}} E-Mails konnten nicht wiederhergestellt werden. Versuchen Sie es erneut.',
  },
  open: 'Öffnen',
  openInNewTab: 'In neuem Tab öffnen',
  askMacro: 'Macro fragen',
  findInChannel: 'Im Kanal suchen',
  archiveWhenPullRequestsMerge: 'Archivieren, wenn die PRs gemergt sind',
  archiveWhenSessionCloses: 'Bei Sitzungsende archivieren',
  autoArchiveUseDefaultOn: 'Standard verwenden (Ein)',
  autoArchiveUseDefaultOff: 'Standard verwenden (Aus)',
  autoArchiveOn: 'Ein',
  autoArchiveOff: 'Aus',
  openProjectNamed: 'Projekt „{{name}}“ öffnen',
  changeProject: 'Projekt ändern',
  openSourceNamed: 'Quelle „{{name}}“ öffnen',
  changeSource: 'Quelle ändern',
  openEntityNamed: '„{{name}}“ öffnen',
  changeEntity: '{{property}} ändern',
  unlinkValue: 'Verknüpfung aufheben',
  unlinking: 'Verknüpfung wird aufgehoben…',
  unpinProperty: 'Eigenschaft loslösen',
  removeLink: 'Link entfernen',
  discardDraftCommand: {
    one: 'Entwurf verwerfen',
    other: 'Entwürfe verwerfen',
  },
  shareCommand: {
    one: 'Teilen',
    other: 'Elemente teilen',
  },
  downloadDocx: 'Herunterladen',
  downloadEml: 'Als .eml herunterladen',
  downloadEmlFailed:
    'Die E-Mail konnte nicht heruntergeladen werden. Versuchen Sie es erneut.',
  createEvent: 'Termin erstellen',
  propertyValuesLoading: '{{values}} werden geladen…',
  propertyValuesUnavailable: '{{values}} nicht verfügbar',
  propertyLinks: 'Verknüpfungen',
  view: 'Anzeigen',
  clearSelection: 'Auswahl aufheben',
  toastOpenSplit: 'Bereich öffnen',
  toastFolderCreated: '„{{name}}“ erstellt',
  toastFolderUploaded: '„{{name}}“ hochgeladen',
  toastFolderCreateFailed: 'Ordner konnte nicht erstellt werden',
  toastFolderCreateError:
    'Der Ordner konnte nicht erstellt werden. Versuchen Sie es erneut.',
  toastFolderItemsSaveFailed:
    'Der Ordner wurde erstellt, aber einige Elemente konnten nicht gespeichert werden. Versuchen Sie es erneut, um die restlichen Tags und Dateien hinzuzufügen.',
  toastChannelAccessRequestFailed:
    'Ihre Beitrittsanfrage konnte nicht gesendet werden',
  toastChannelAccessWithdrawalFailed:
    'Ihre Anfrage konnte nicht zurückgezogen werden',
  toastChannelAccessResolveFailed:
    'Die Anfrage konnte nicht beantwortet werden',
  toastAutoArchiveFailed:
    'Automatische Archivierung konnte nicht geändert werden',
  toastDiscardDraftFailed: 'Entwurf konnte nicht verworfen werden',
  toastNotificationLevelFailed:
    'Benachrichtigungen konnten nicht aktualisiert werden',
  toastMarkedDoneNotificationsUnsaved: {
    one: '{{count}} Element als erledigt markiert. Die zugehörigen Benachrichtigungen konnten nicht entfernt werden.',
    other:
      '{{count}} Elemente als erledigt markiert. Die zugehörigen Benachrichtigungen konnten nicht entfernt werden.',
  },
  toastWaitingToSync: '{{message}}, Synchronisierung steht aus',
  movePickerTitle: {
    one: '{{count}} Element in Ordner verschieben',
    other: '{{count}} Elemente in Ordner verschieben',
  },
  movePickerSearch: 'Ordner suchen oder benennen…',
  movePickerOpenInSplit: 'In Bereich öffnen',
  movePickerCreatedByYou: 'Von Ihnen erstellt',
  movePickerSharedWithYou: 'Mit Ihnen geteilt',
  movePickerCreate: 'Neuer Ordner „{{name}}“',
  movePickerLoading: 'Ordner werden geladen…',
  movePickerEmpty: 'Neuen Ordnernamen eingeben.',
  movePickerMoving: 'Wird verschoben…',
  movePickerKeyboardHint: '↑ ↓ Auswählen · Eingabe Verschieben · Esc Abbrechen',
  movePickerTouchHint: 'Tippen Sie auf den Zielordner',
  dragMoreItems: {
    one: '+ {{count}} weiteres Element',
    other: '+ {{count}} weitere Elemente',
  },
  dropIntoFolder: {
    one: '{{count}} Element in diesen Ordner verschieben',
    other: '{{count}} Elemente in diesen Ordner verschieben',
  },
  toastCopyFailed: {
    one: 'Element konnte nicht kopiert werden',
    other: 'Elemente konnten nicht kopiert werden',
  },
  toastDuplicateFolderFailed: 'Ordner konnte nicht dupliziert werden',
  folderDuplicateLimitHint:
    'Ordner mit insgesamt mehr als 100 Dateien, Chats und Unterordnern können nicht dupliziert werden.',
  toastGithubLinkCopied: 'GitHub-Link in die Zwischenablage kopiert',
  toastGithubLinkCopyFailed: 'GitHub-Link konnte nicht kopiert werden',
  toastBranchNameCopied: 'Branch-Name in die Zwischenablage kopiert',
  download: 'Herunterladen',
  print: 'Drucken',
  downloadAsDocx: 'Als DOCX herunterladen',
  betaBadge: 'Beta',
  folderActions: 'Ordneraktionen',
  downloadAsXlsx: 'Als Excel-Datei (.xlsx) herunterladen',
  downloadAsCsv: 'Als CSV herunterladen',
  chatAboutProject: 'Chat',
  presentationActions: 'Präsentationsaktionen',
  documentActions: 'Dokumentaktionen',
  agentActions: 'Agentenaktionen',
  copyGithubLink: 'GitHub-Link kopieren',
  prMerge: 'Mergen',
  prMerging: 'Wird gemergt…',
  prMergeWaitsOnChecksTooltip:
    'Mergen ist möglich, sobald alle Prüfungen bestanden sind',
  prReadyForReview: 'Bereit zur Prüfung',
  prConvertToDraft: 'In Entwurf umwandeln',
  prClose: 'Pull Request schließen',
  prReopen: 'Pull Request wieder öffnen',
  prActions: 'Pull-Request-Aktionen',
  prMoreActions: 'Weitere Pull-Request-Aktionen',
  toastPrReopenFailed: 'Pull Request konnte nicht wieder geöffnet werden',
  toastPrReadyForReviewFailed:
    'Pull Request konnte nicht als prüfbereit markiert werden',
  toastPrConvertToDraftFailed:
    'Pull Request konnte nicht in einen Entwurf umgewandelt werden',
  toastPrCloseFailed: 'Pull Request konnte nicht geschlossen werden',
  toastProjectActionLoadFailed: 'Projektaktion konnte nicht geöffnet werden',
  toastProjectsDeleted: {
    one: 'Projekt gelöscht',
    other: '{{count}} Projekte gelöscht',
  },
  deleteProjectsTitle: {
    one: 'Projekt löschen?',
    other: '{{count}} Projekte löschen?',
  },
  deleteProjectsDescription: {
    one: 'Das Projekt und seine Aktivitäten werden gelöscht. Die Aufgaben bleiben in Ihrem Arbeitsbereich erhalten.',
    other:
      'Diese Projekte und ihre Aktivitäten werden gelöscht. Die Aufgaben bleiben in Ihrem Arbeitsbereich erhalten.',
  },
  deleteProjectsLabel: {
    one: 'Projekt löschen',
    other: '{{count}} Projekte löschen',
  },
  deleteProjectsFailed: 'Löschen fehlgeschlagen. Versuchen Sie es erneut.',
  deleteProjectsPartlyFailed: {
    one: '{{deleted}} von {{count}} gelöscht. Der Rest konnte nicht gelöscht werden.',
    other:
      '{{deleted}} von {{count}} gelöscht. Der Rest konnte nicht gelöscht werden.',
  },
  turnOnWideMode: 'Breite Ansicht einschalten',
  turnOffWideMode: 'Breite Ansicht ausschalten',
  showHtmlCode: 'Code anzeigen',
  showHtmlRendered: 'Vorschau anzeigen',
  downloadFailed: 'Datei konnte nicht heruntergeladen werden',
  downloadFailedTryAgain:
    'Versuchen Sie es erneut. Die Datei ist möglicherweise nicht mehr verfügbar.',
  downloadStillProcessing:
    'Dieses Dokument wird noch verarbeitet. Versuchen Sie es gleich noch einmal.',
  prMergeAria: 'Pull Request #{{identifier}} mergen',
  prMergingAria: 'Wird gemergt… Pull Request #{{identifier}}',
  prMergeRetryStatusAria:
    'Status von Pull Request #{{identifier}} erneut abrufen',
  prMergeConfirmTitle: 'Pull Request mergen?',
  prMergeConfirmLabel: 'Pull Request mergen',
  prMergeDescription:
    'Der Pull Request wird auf GitHub in seinen Basis-Branch gemergt.',
  prMergeConflictsTooltip: 'Dieser Pull Request hat Merge-Konflikte',
  toastPrMergeRequested: 'Merge angefordert. GitHub verarbeitet den Stack.',
  toastPrMergeQueued:
    'Zur Merge-Warteschlange hinzugefügt. Das bedeutet nicht, dass er gemergt wurde.',
  toastPrMergeScopeUnavailable:
    'Der aktuelle Merge-Umfang konnte nicht gelesen werden. Versuchen Sie es erneut.',
  prMergeRetryStatus: 'Status erneut abrufen',
  prMergeCheckingStatusTooltip: 'Die bestehende Merge-Anfrage wird geprüft',
  prMergeStatusUnknownTooltip:
    'Das Ergebnis des Merges ist unbekannt. „Erneut versuchen“ prüft nur die bestehende Anfrage.',
  prMergeStackDescription:
    'Dieser Pull Request und alle darunterliegenden offenen Pull Requests im Stack, die dafür infrage kommen, werden gemergt. GitHub prüft die Regeln für den gesamten Vorgang.',
} satisfies NonNullable<PartialDictionary['entityActions']>;
