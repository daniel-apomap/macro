export default {
  newFolder: 'Neuer Ordner',
  selectedFolder: 'Ausgewählter Ordner',
  folderName: 'Ordnername',
  expandFolderDraft: 'In einem Bereich weiterbearbeiten',
  clearDraft: 'Entwurf leeren',
  dropFolderContents: 'Dateien oder Unterordner hier ablegen',
  addFolderContents: 'Fügen Sie hier den Inhalt des neuen Ordners hinzu.',
  addFolder: 'Ordner hinzufügen',
  folderContents: 'Ordnerinhalt',
  removeFile: '„{{name}}“ entfernen',
  remove: 'Entfernen',
  insideFolder: 'In „{{destination}}“',
  loadingTags: 'Tags werden geladen …',
  preparingFiles: 'Dateien werden vorbereitet …',
  creatingFolder: 'Ordner wird erstellt …',
  prepareFilesFailed:
    'Die Dateien konnten nicht vorbereitet werden. Wählen Sie sie erneut aus.',
  dropFilesHere: 'Legen Sie Dateien hier ab, um sie diesem Ort hinzuzufügen',
  uploadPreparing: '„{{name}}“ wird vorbereitet',
  uploadSending: '„{{name}}“ wird hochgeladen',
  uploadProcessing: '„{{name}}“ wird verarbeitet',
  uploadsPreparing: {
    one: '{{count}} Datei wird vorbereitet',
    other: '{{count}} Dateien werden vorbereitet',
  },
  uploadsSending: {
    one: '{{count}} Datei wird hochgeladen',
    other: '{{count}} Dateien werden hochgeladen',
  },
  uploadsProcessing: {
    one: '{{count}} Datei wird verarbeitet',
    other: '{{count}} Dateien werden verarbeitet',
  },
  uploaded: '„{{name}}“ wurde hochgeladen',
  uploadFailed:
    '„{{name}}“ konnte nicht hochgeladen werden. Versuchen Sie es erneut.',
  uploadFailedAppVersion:
    '„{{name}}“ konnte mit dieser App-Version nicht hochgeladen werden. Aktualisieren Sie Macro oder laden Sie die Datei im Browser hoch.',
  uploadFailedConnection:
    '„{{name}}“ konnte nicht hochgeladen werden. Prüfen Sie Ihre Verbindung und versuchen Sie es erneut.',
  uploadFailedSignIn:
    '„{{name}}“ konnte nicht hochgeladen werden. Melden Sie sich erneut an und versuchen Sie es noch einmal.',
  uploadFailedTooLarge: '„{{name}}“ ist zu groß zum Hochladen.',
  uploadFailedServer:
    '„{{name}}“ konnte wegen eines Serverfehlers nicht hochgeladen werden. Versuchen Sie es gleich noch einmal.',
  uploadCancelled: 'Upload abgebrochen: „{{name}}“',
  uploadTryAgain: 'Der Upload ist fehlgeschlagen. Versuchen Sie es erneut.',
  fileSizeLimit:
    'Die Datei „{{name}}“ überschreitet die maximale Größe von {{limit}}.',
  unsupportedFileType:
    'Der Dateityp {{type}} wird für „{{name}}“ nicht unterstützt.',
  uploadNameTooLong: 'Der Name ist zu lang',
  uploadNameTooLongLimit: {
    one: 'Der Name ist zu lang (maximal {{count}} Zeichen)',
    other: 'Der Name ist zu lang (maximal {{count}} Zeichen)',
  },
  namedFolderFileCountLimit: {
    one: 'Der Ordner „{{name}}“ darf höchstens {{count}} Datei enthalten.',
    other: 'Der Ordner „{{name}}“ darf höchstens {{count}} Dateien enthalten.',
  },
  folderFileCountLimit: {
    one: 'Der Ordner darf höchstens {{count}} Datei enthalten.',
    other: 'Der Ordner darf höchstens {{count}} Dateien enthalten.',
  },
  namedFolderFileCountExceeded: {
    one: 'Der Ordner „{{name}}“ enthält {{count}} Datei. Erlaubt: {{limit}}.',
    other:
      'Der Ordner „{{name}}“ enthält {{count}} Dateien. Erlaubt: {{limit}}.',
  },
  folderFileCountExceeded: {
    one: 'Der Ordner enthält {{count}} Datei. Erlaubt: {{limit}}.',
    other: 'Der Ordner enthält {{count}} Dateien. Erlaubt: {{limit}}.',
  },
  folderSizeLimit:
    'Der Ordner „{{name}}“ überschreitet die maximale Größe von {{limit}}.',
  folderUploadPartial: {
    one: '{{count}} Element in „{{name}}“ konnte nicht hochgeladen werden',
    other: '{{count}} Elemente in „{{name}}“ konnten nicht hochgeladen werden',
  },
  folderUploadFailed: '„{{name}}“ konnte nicht hochgeladen werden',
  folderUploadSomeFilesFailed:
    'Einige Dateien in „{{name}}“ konnten nicht hochgeladen werden',
  folderUploadFilesFailed: {
    one: '„{{name}}“ wurde hochgeladen, aber {{count}} von {{total}} Dateien konnte nicht hochgeladen werden',
    other:
      '„{{name}}“ wurde hochgeladen, aber {{count}} von {{total}} Dateien konnten nicht hochgeladen werden',
  },
  folderUploadUnconfirmed:
    'Der Upload von „{{name}}“ konnte nicht bestätigt werden. Sehen Sie in Drive nach.',
  folderUploadCheckLater:
    'Der Upload von „{{name}}“ konnte nicht bestätigt werden. Sehen Sie in einigen Minuten in Drive nach.',

  // Sharing
  sharing: 'Freigabe',
  shareHeading: '„{{name}}“ freigeben',
  shareHeadingPrefix: 'Freigeben:',
  shareAlreadyShared: 'Dieses Element wurde für Sie freigegeben.',
  shareCopyLink: 'Freigabelink kopieren',
  shareLinkCopyHint:
    'Wenn Sie diesen Link in einer Macro-Nachricht senden, erhalten die Empfänger automatisch Zugriff.',
  shareExternalChatOwnerOnly:
    'Nur die Person, der dieser Chat gehört, kann ihn freigeben. Zum Senden benötigen Sie ein eigenes verbundenes Konto.',
  sharePipelineEditorsOnly:
    'Nur Personen mit Bearbeitungsrechten können diese Pipeline freigeben. Sie können einen Link für Personen kopieren, die bereits Zugriff haben.',
  shareSessionOwnerOnly:
    'Nur die Person, der diese Sitzung gehört, kann sie freigeben. Sie können einen Link für Personen kopieren, die bereits Zugriff haben.',
  shareProjectOwnerOnly:
    'Nur die Person, der dieses Projekt gehört, kann es freigeben. Sie können einen Link für Personen kopieren, die bereits Zugriff haben.',
  shareExternalChatInvite:
    'Laden Sie jemanden ein, diese Unterhaltung zu lesen. Zum Senden benötigt die Person ein eigenes verbundenes Konto.',
  shareLoadingLink: 'Linkfreigabe wird geladen',
  shareLoadingForm: 'Freigabeformular wird geladen',
  shareLoadingPeople: 'Personen mit Zugriff werden geladen',
  sharePeopleWithAccess: 'Personen mit Zugriff',
  shareConversation: 'Unterhaltung',
  shareOtherRecipients: {
    one: '{{names}} und {{count}} weitere Person',
    other: '{{names}} und {{count}} weitere Personen',
  },
  shareCanRespond: 'Kann antworten (Kanal)',
  shareView: 'Ansehen',
  shareComment: 'Kommentieren',
  shareEdit: 'Bearbeiten',
  shareCanView: 'Kann ansehen',
  shareCanComment: 'Kann kommentieren',
  shareCanEdit: 'Kann bearbeiten',
  shareRemoveAccess: 'Zugriff entziehen',
  shareAccessLevel: 'Zugriffsstufe',
  shareLink: 'Link',
  shareLinkScope: 'Wer den Link öffnen kann',
  shareLinkExisting: 'Nur Personen mit Zugriff',
  shareLinkExistingHint:
    'Der Link funktioniert nur für Personen, die bereits Zugriff haben.',
  shareLinkPublic: 'Alle mit dem Link',
  shareLinkPublicHint: 'Alle mit dem Link können auf dieses Element zugreifen.',
  shareLinkTeam: 'Teammitglieder mit dem Link',
  shareLinkTeamHint:
    'Mitglieder des Teams, dem das Element gehört, können den Link öffnen. Andere Personen müssen Sie einzeln hinzufügen.',
  sharePublic: 'Öffentlich',
  shareTeam: 'Team',
  shareJustMe: 'Nur ich',
  shareJustMeHint: 'Nur Sie haben Zugriff auf dieses Element.',
  shareExplicitHint: 'Für bestimmte Personen oder Kanäle freigegeben.',
  shareTeamDirectHint:
    'Direkt für das Team der verantwortlichen Person freigegeben.',
  shareTeamAccess: 'Teamzugriff',
  shareTeamAccessLevel: 'Zugriffsstufe des Teams',
  shareTeamDocument:
    'Dieses Dokument direkt für das Team des Eigentümers freigeben.',
  shareTeamChat: 'Diesen Chat direkt für das Team des Eigentümers freigeben.',
  shareTeamCall: 'Diesen Anruf direkt für das Team des Eigentümers freigeben.',
  shareTeamFolder:
    'Diesen Ordner direkt für das Team des Eigentümers freigeben.',
  shareTeamSession:
    'Diese Agentensitzung direkt für das Team des Eigentümers freigeben.',
  shareTeamProject:
    'Dieses Projekt direkt für das Team des Eigentümers freigeben.',
  shareTeamPipeline:
    'Diese Pipeline direkt für das Team des Eigentümers freigeben.',
  shareTeamDatabase:
    'Diese Datenbank direkt für das Team des Eigentümers freigeben.',
  shareTeamSnippet:
    'Diesen Ausschnitt direkt für das Team des Eigentümers freigeben.',
  shareNoTeamAccess: 'Kein Teamzugriff',
  shareTeamFailed: 'Der Teamzugriff konnte nicht geändert werden',
  shareTeamRemoved: 'Teamzugriff entzogen',
  shareTeamUpdated: 'Teamzugriff aktualisiert',
  shareNewAccessLevel: 'Zugriffsstufe: {{level}}',
  shareLinkFailed: 'Der Zugriff per Link konnte nicht geändert werden',
  shareLinkDisabled: 'Linkfreigabe deaktiviert',
  shareLinkUpdated: 'Linkfreigabe aktualisiert',
  shareChannelRemoved: 'Kanalzugriff entzogen',
  shareFolderRemoved: 'Ordnerzugriff entzogen',
  shareChannelRemoveFailed: 'Der Kanalzugriff konnte nicht entzogen werden',
  shareProjectChannelRemoved:
    'Der Kanal hat keinen Zugriff mehr auf dieses Projekt',
  shareChannelResponseRemoved: 'Die Mitglieder können nicht mehr antworten',
  shareChannelUpdated: 'Zugriffsstufe des Kanals geändert',
  shareChannelUpdateFailed: 'Der Kanalzugriff konnte nicht geändert werden',
  shareRecipient: 'An: E-Mail-Adresse oder Gruppe',
  shareGroup: 'Als Gruppennachricht senden',
  shareGroupHint: 'Erstellt eine neue Gruppennachricht mit allen Empfängern',
  shareIndividualHint: 'Sendet eine Nachricht an jeden Empfänger',
  shareMessage: 'Optionale Nachricht',
  shareSetChannelFailed: 'Die Kanalberechtigungen konnten nicht gesetzt werden',
  shareMessageFailed: 'Die Nachricht konnte nicht gesendet werden',
  shareSomeMessagesFailed: 'Einige Nachrichten konnten nicht gesendet werden',
  shareMessagesSent: 'Nachrichten gesendet',
  shareMessageSent: 'Nachricht gesendet',
  shareViewInChannel: 'Im Kanal ansehen',
  sharePersonAccess: 'Zugriffsstufe der Person',
  shareRequestedAccessLevel: 'Angeforderte Zugriffsstufe',
  shareGrantLevel: 'Zu gewährende Zugriffsstufe',
  shareGrantAccess: 'Zugriff gewähren',
  sharePermissionRequests: 'Zugriffsanfragen',
  sharePendingRequestCount: {
    one: '{{count}} ausstehende Zugriffsanfrage',
    other: '{{count}} ausstehende Zugriffsanfragen',
  },
  sharePermissionRequestCount: {
    one: 'Zugriffsanfragen ({{count}})',
    other: 'Zugriffsanfragen ({{count}})',
  },
  shareRequestedLevelOnDate: 'Zugriff angefragt: {{level}} · {{date}}',
  shareFirstPage: 'Erste Seite',
  shareMoreRequests: 'Weitere Anfragen',
  shareAccessRequested: 'Zugriff angefragt',
  shareRequestSent: 'Anfrage gesendet',
  shareChangeRequest: 'Anfrage ändern',
  shareCanRequestAfter:
    'Sie können nach dem {{date}} eine neue Anfrage senden.',
  shareDeniedRetryAfter:
    'Die Anfrage wurde abgelehnt. Sie können nach dem {{date}} eine neue Anfrage senden.',
  shareMacroEmail: 'Macro-E-Mail-Adresse',
  shareAddPerson: 'Person hinzufügen',
  shareInviteSuccess: 'Leserechte gewährt.',
  shareInviteFailed:
    'Die Person konnte nicht hinzugefügt werden. Prüfen Sie die Macro-E-Mail-Adresse und versuchen Sie es erneut.',
  shareAccessUpdateFailed:
    'Der Zugriff konnte nicht geändert werden. Laden Sie die Ansicht neu und versuchen Sie es erneut.',
  shareRequestsLoadFailed: 'Die Zugriffsanfragen konnten nicht geladen werden.',
  shareLoadingRequests: 'Zugriffsanfragen werden geladen …',
  shareCopyLinkFailed: 'Der Link konnte nicht kopiert werden',
};
