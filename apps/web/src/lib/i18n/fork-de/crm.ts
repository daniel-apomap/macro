import type { PartialDictionary } from '../dictionary';

export default {
  policyModeCurrent: 'Aktuell',
  phone: 'Telefon',
  addPhone: 'Telefonnummer hinzufügen',
  editPhone: 'Telefonnummer bearbeiten',
  removePhone: 'Telefonnummer entfernen',
  savePhone: 'Speichern',
  callPhone: '{{number}} anrufen',
  phonePlaceholder: 'Telefonnummer',
  phoneInvalid: 'Geben Sie eine gültige Telefonnummer ein.',
  phoneChanged:
    'Die Nummer hat sich geändert. Schließen Sie den Editor und versuchen Sie es erneut.',
  phoneCountry: 'Landesvorwahl',
  phoneCountryValue: 'Landesvorwahl: {{country}} ({{code}})',
  searchCountries: 'Länder oder Vorwahlen suchen',
  noMatchingCountries: 'Keine Länder für „{{query}}“ gefunden',
  privacyArchivedCompanyDomainsNote:
    'Stellen Sie eine archivierte Firma wieder her, um ihre Domain zu entfernen.',
  legacyCompanyDealFieldsNote: {
    one: 'Deals gehören jetzt zu Pipeline-Einträgen. Dieser Wert ist schreibgeschützt.',
    other:
      'Deals gehören jetzt zu Pipeline-Einträgen. Diese Werte sind schreibgeschützt.',
  },
  stagesTitle: 'Standardphasen für neue Pipelines',
  stagesDescription:
    'Neue Pipelines beginnen mit diesen Phasen. Änderungen wirken sich auf keine bestehende Pipeline aus; die Phasen einer Pipeline bearbeiten Sie über ihr Feld „Phase“.',
  stagesOwnerOnly:
    'Neue Pipelines beginnen mit diesen Phasen. Änderungen wirken sich auf keine bestehende Pipeline aus; die Phasen einer Pipeline bearbeiten Sie über ihr Feld „Phase“. Nur der Teameigentümer kann sie ändern.',
  stagesAdminOnly:
    'Neue Pipelines beginnen mit diesen Phasen. Änderungen wirken sich auf keine bestehende Pipeline aus; die Phasen einer Pipeline bearbeiten Sie über ihr Feld „Phase“. Nur Team-Admins können sie ändern.',
  stageName: 'Phasenname',
  stageNewName: 'Name der neuen Phase',
  stageAdd: 'Phase hinzufügen',
  stageRenameNamed: '„{{name}}“ umbenennen',
  stageSave: 'Phasennamen speichern',
  stageCancelRename: 'Umbenennen abbrechen',
  stageMoveUp: 'Nach oben',
  stageMoveUpNamed: '„{{name}}“ nach oben verschieben',
  stageMoveDown: 'Nach unten',
  stageMoveDownNamed: '„{{name}}“ nach unten verschieben',
  stageReorder: 'Durch Ziehen oder mit den Pfeiltasten neu anordnen',
  stageReorderNamed:
    '„{{name}}“ neu anordnen. Verwenden Sie die Pfeiltasten nach oben oder unten.',
  stageRequired: 'Mindestens eine Phase ist erforderlich',
  stageDelete: 'Phase löschen',
  stageDeleteNamed: '„{{name}}“ löschen',
  stageDeleteDescription:
    'Neue Pipelines beginnen nicht mehr mit {{name}}. Bestehende Pipelines behalten ihre Phasen.',
  stagesCustomize: 'Anpassen',
  stagesReset: 'Standardphasen zurücksetzen',
  stagesResetDefaults: 'Auf Standard zurücksetzen',
  stagesResetDescription:
    'Neue Pipelines beginnen wieder mit den Standardphasen von Macro. Bestehende Pipelines behalten ihre Phasen.',
  stagesUnavailable: 'Die Phasen konnten nicht geladen werden.',
  settingsNoTeam:
    'Treten Sie einem Team bei oder erstellen Sie eines, um das CRM einzurichten.',
  emailSync: 'E-Mail-Synchronisierung',
  excludePersonalEmail: 'Private E-Mail-Adressen ausschließen',
  excludePersonalEmailDescription:
    'Personen mit Adressen bei gmail.com, outlook.com und anderen privaten Anbietern werden nicht übernommen. Ist die Einstellung aus, werden sie als Personen ohne Unternehmen hinzugefügt.',
  excludePersonalEmailAdminOnly:
    'Personen mit Adressen bei gmail.com, outlook.com und anderen privaten Anbietern werden nicht übernommen. Nur Teamadmins können das ändern.',
  blockedDomains: 'Blockierte Domains',
  blockedDomainsDescription:
    'Diese Ausschlüsse gelten für das Team. Passende E-Mails werden nicht beigesteuert und passende Konversationen im CRM ausgeblendet. Unternehmen, Personen und ihr Archivstatus bleiben unverändert.',
  blockedDomainsUnavailable:
    'Die blockierten Domains konnten nicht geladen werden. Laden Sie die Seite erneut.',
  noBlockedDomains: 'Keine blockierten Domains.',
  blockDomainsFailed: '{{domains}} konnten nicht blockiert werden.',
  blockDomainFailed:
    '{{domain}} konnte nicht blockiert werden. Versuchen Sie es erneut.',
  unblockDomainFailed:
    'Die Blockierung von {{domain}} konnte nicht aufgehoben werden. Versuchen Sie es erneut.',
  retryDomains: 'Fehlgeschlagene Domains erneut versuchen',
  unblockDomain: 'Blockierung aufheben',
  unblockNamedDomain: 'Blockierung von {{domain}} aufheben',
  domainToBlock: 'Zu blockierende Domain',
  domainInputPlaceholder: 'Domain blockieren, z. B. acme.com',
  blockDomain: 'Blockieren',
  blockingDomains: 'Domains werden blockiert…',
  searchCreators: 'Nach Erstellern suchen…',
  accessDenied: 'Sie haben keinen Zugriff auf das CRM',
  accessDeniedHelp:
    'Bitten Sie einen Team-Admin oder Team-Inhaber, Ihren Zugriff wiederherzustellen.',
  accessCheckFailed: 'Ihr CRM-Zugriff konnte nicht geprüft werden.',
  listLoadFailed: 'Diese Liste konnte nicht geladen werden.',
  listReloadHelp: 'Versuchen Sie erneut, diese Ansicht zu laden.',
  tryAgain: 'Erneut versuchen',
  memberAccessAlways: 'Inhaber und Admins haben immer Zugriff auf das CRM.',
  memberAccessFor: 'CRM-Zugriff für {{name}}',
  memberAccess: 'CRM-Zugriff',
  memberAccessOff: 'Kein CRM-Zugriff',
  memberAccessFixed: 'Hat immer CRM-Zugriff',
  memberAccessTitle: 'Wer das CRM nutzen kann',
  memberAccessLoadFailed:
    'Die CRM-Zugriffsrechte konnten nicht geladen werden.',
  memberAccessDescription:
    'Personen ohne CRM-Zugriff sehen weder den Bereich „Kunden“ noch CRM-Datensätze. Ihre eigenen Einstellungen zur E-Mail-Freigabe bleiben erhalten.',
  policyChange: 'Ändern',
  policyRules: 'Freigaberegeln',
  policyEdit: 'JSON bearbeiten',
  policySetup: 'Regeln einrichten',
  policyChoices:
    'Wählen Sie nach Threads, Personen, Adressen, Domains oder Unternehmen aus.',
  policySelected: 'Hauptpostfach · Nach Regeln ausgewählt',
  policyAll: 'Hauptpostfach · Alle freigabefähigen E-Mails',
  policyOff: 'Hauptpostfach · Freigabe aus',
  policyRuleDescription:
    'Ein Thread wird einbezogen, wenn mindestens eine Regel zutrifft. Private Threads und gesperrte Domains haben Vorrang.',
  policyDomain: 'Domain',
  policyAddress: 'Adresse',
  policyContact: 'Person',
  policyCompany: 'Unternehmen',
  policyThread: 'Thread',
  policyDomainDescription: 'Diese Domain und ihre Subdomains',
  policyContactDescription:
    'Alle derzeit hinterlegten Adressen dieses Kontakts',
  policyCompanyDescription:
    'Nur die aktuellen Domains des Unternehmens. Nutzen Sie Kontaktregeln, um Personen hinzuzufügen.',
  policyThreadDescription: 'Dieser Thread in Ihrem Hauptpostfach',
  policyUnavailableRecord:
    'Der Name des Datensatzes ist nicht verfügbar. Die gespeicherte Regel bleibt erhalten.',
  policyEmpty: 'Keine Regeln. Ohne Regeln werden keine E-Mails ausgewählt.',
  policyHistory: 'Verlauf',
  policyPreview: 'Anzahlen in der Vorschau',
  policyRecordsRemain:
    'Wenn Sie die Freigabe ändern oder beenden, werden Ihre nicht mehr freigegebenen E-Mail-Kopien ausgeblendet. Beim Beenden können Sie die Unternehmen und Personen entfernen, die nur Ihr Postfach hinzugefügt hat; alles andere bleibt erhalten. Die freigegebene Kopie eines anderen Teammitglieds kann weiterhin sichtbar sein.',
  policyEffect:
    'Trifft eine Regel für eine Person oder Domain zu, wird der gesamte Thread freigegeben, einschließlich bisheriger und künftiger Nachrichten. Regeln für Personen und Unternehmen verwenden deren aktuelle Adressen und Domains. Ihre Ausschlüsse gelten immer.',
  policyEditorTitle: 'Freigaberegeln bearbeiten',
  policyEditorDescription:
    'Ersetzen Sie Ihre Freigaberegeln im JSON-Format. Ihr Agent kann die Regeln auch für Sie verwalten.',
  policyDefinition: 'Regeldefinition',
  policyFormatHelp:
    'Verwenden Sie die Regeltypen thread, address, contact, domain und company. Für Personen, Unternehmen und Threads wird die jeweilige Datensatz-ID verwendet.',
  policyJsonLabel: 'Freigaberegeln als JSON',
  policyFormat: 'Regelformat',
  policyWhenSaved: 'Beim Speichern',
  policySaveEffect:
    'Beim Speichern werden die Regeln geprüft und ersetzen die aktiven Regeln. Passende E-Mails werden freigegeben. Eine Vorschau ist optional.',
  policySave: 'Speichern und freigeben',
  policySaving: 'Regeln werden geprüft und gespeichert …',
  policySaved: 'Regeln gespeichert. Passende E-Mails sind jetzt freigegeben.',
  policyInvalidJson:
    'Prüfen Sie das JSON. Verwenden Sie schema_version: 1 und eine include-Liste.',
  policyCanonicalized:
    'Die Regeln wurden vereinheitlicht und sortiert. Doppelte Regeln wurden entfernt. Im Editor sehen Sie die gespeicherte Definition.',
  policyBroadWarning:
    'Regel {{index}} kann den Großteil Ihrer E-Mails auswählen, da sie auf Ihre Adresse oder Domain zutrifft.',
  policyInactiveWarning:
    'Regel {{index}} hat derzeit keine aktiven Ziele. Die gespeicherte Regel bleibt erhalten.',
  policyConflictTitle: 'Die Freigabe hat sich seit dem Öffnen geändert',
  policyConflictDescription:
    'Ihre Änderungen bleiben erhalten. Prüfen Sie die aktuellen Regeln, bevor Sie erneut speichern.',
  policyInspect: 'Aktuelle Regeln anzeigen',
  policyReviewTitle: 'Aktuelle Freigaberegeln',
  policyReviewDescription:
    'Vergleichen Sie die aktuellen Regeln mit Ihrem Entwurf. Dabei wird nichts gespeichert oder freigegeben.',
  policyUseReviewed: 'Regeln geprüft. Zurück zu meinem Entwurf',
  policyDraft: 'Ihr Entwurf',
  policyGateOff:
    'Sie können Regeln derzeit nicht bearbeiten und keine Vorschau der Anzahlen abrufen. Sie können weiterhin Ihre Regeln und den Verlauf einsehen oder die Freigabe beenden.',
  policyPreviewTitle: 'Vorschau der Freigabe',
  policyPreviewDescription:
    'Die Vorschau zählt nur Threads in Ihrem Hauptpostfach und zeigt keine E-Mail-Inhalte.',
  policyPreviewReady: 'Vorschau kann gestartet werden',
  policyPreviewComplete: 'Vorschau abgeschlossen',
  policyPreviewPartial: 'Vorschau unvollständig',
  policyPreviewRunning: 'Vorschau wird erstellt',
  policyPreviewCancelled: 'Vorschau abgebrochen',
  policyPreviewStale: 'Vorschau ist nicht mehr aktuell',
  policyPreviewStaleDescription:
    'Ihr Entwurf, Ihre Freigabe oder die zugehörigen Datensätze haben sich geändert, oder die Vorschau gehört zu einer früheren Freigabeentscheidung. Starten Sie eine Vorschau für diesen Entwurf, um die aktuellen Anzahlen zu sehen.',
  policyPreviewLowerBounds:
    'Die Anzahlen sind Mindestwerte, keine Gesamtzahlen.',
  policyPreviewScanned: {
    one: '{{count}} Thread geprüft',
    other: '{{count}} Threads geprüft',
  },
  policyPreviewSnapshot: 'Stand: {{time}}',
  policyPreviewLive:
    'Wenn sich die Daten von Personen oder Unternehmen ändern, können deren Regeln nach dieser Vorschau andere Threads auswählen. Andere Teammitglieder können weiterhin ihre eigene Kopie freigeben.',
  policyPreviewRun: 'Vorschau starten',
  policyPreviewAgain: 'Vorschau erneut starten',
  policyPreviewReplace: 'Aktuelle Vorschau ersetzen',
  policyPreviewCancel: 'Vorschau abbrechen',
  policyPreviewRefresh: 'Anzahlen aktualisieren',
  policyAtLeast: { one: 'Mindestens {{count}}', other: 'Mindestens {{count}}' },
  policyCountCurrent: 'Derzeit freigegeben',
  policyCountProposed: 'Würden freigegeben',
  policyCountAdded: 'Neu freigegeben',
  policyCountRemoved: 'Wären nicht mehr freigegeben',
  policyCountRetained: 'Weiterhin freigegeben',
  policyCountDenied: 'Durch Ausschlüsse privat',
  policyHistoryTitle: 'Freigabeverlauf',
  policyHistoryDescription:
    'Änderungen von Ihnen, von Agenten, die für Sie handeln, durch Zusammenführungen und von Team-Admins, die Ihre Freigabe beendet haben.',
  policyHistoryRecent: 'Letzte Änderungen',
  policyHistoryEmpty: 'Noch keine Änderungen.',
  policyHistoryOlder: 'Ältere Änderungen laden',
  policyHistoryReadOnly:
    'Wenn Sie eine gespeicherte Regeldefinition öffnen, ändert sich Ihre Freigabe nicht.',
  policyViewRules: 'Regeln anzeigen',
  policyActionRules: 'Freigaberegeln ersetzt',
  policyActionAll: 'Alle freigabefähigen E-Mails freigegeben',
  policyActionWithdraw: 'Freigabe beendet',
  policyActionRevoke: 'Postfachzugriff entzogen',
  policyActionTargets: 'Ziele der Freigaberegeln geändert',
  policyActionMerged: 'Unternehmen zusammengeführt',
  policyActionPeopleMerged: 'Personen zusammengeführt',
  emailSharingChangedBody:
    'Unternehmen aus Ihren Freigaberegeln wurden zusammengeführt. Ihre Regeln wurden entsprechend aktualisiert.',
  emailSharingChangedPeopleBody:
    'Personen aus Ihren Freigaberegeln wurden zusammengeführt. Ihre Regeln wurden entsprechend aktualisiert.',
  policyActionUnknown: 'Freigabe geändert',
  policyActorMember: 'Sie',
  policyActorAgent: 'Ihr Agent',
  policyActorApi: 'Ihre autorisierte API-Sitzung',
  policyActorSystem: 'System',
  policyActorUnknown: 'Nicht zuzuordnen',
  policyAttribution: '{{actor}} · {{time}}',
  policyUpdated: 'Aktualisiert durch {{actor}} · {{time}}',
  policyRevisionTitle: 'Gespeicherte Freigaberegeln',
  policyRevisionUnavailable:
    'Diese gespeicherte Definition ist nicht verfügbar.',
  policyRevisionDescription:
    'Hier sehen Sie die gespeicherte Regeldefinition. Die Regeln verwenden die aktuellen Daten der Personen und Unternehmen. Sie sehen hier nicht, welche E-Mails früher einbezogen waren.',
  policyFormatTitle: 'Fünf Regeltypen',
  policyFormatDescription:
    'Verwenden Sie schema_version: 1 und ein include-Array. Ein leeres Array wählt nichts aus. Eine passende Regel genügt. Ausschlüsse haben immer Vorrang.',
  policyModeTitle: 'E-Mail-Freigabe ändern',
  policyModeDescription:
    'Wählen Sie, welche E-Mails aus Ihrem Hauptpostfach freigegeben werden.',
  policyModeSelected: 'Nach Regeln ausgewählt',
  policyModeAll: 'Alle freigabefähigen E-Mails',
  policyModeAllDescription:
    'Alle bisherigen und künftigen E-Mails freigeben, soweit Ihre Ausschlüsse es zulassen.',
  policyReviewAll: 'Alle freigabefähigen E-Mails freigeben',
  policyReviewAllDescription:
    'Alle freigabefähigen bisherigen und künftigen E-Mails aus „{{mailbox}}“ werden für Ihr Team freigegeben. Gesperrte Domains, Einstellungen für private E-Mails und ausgeschlossene Threads gelten weiterhin.',
  policySharingOptions: 'Freigabeoptionen',
  policyStoppedTitle: 'E-Mail-Freigabe beendet',
  policyStoppedDescription:
    'E-Mails aus Ihrem Postfach werden nicht mehr für dieses Team freigegeben.',
  policyInboxConnected:
    'Ihr Postfach bleibt verbunden. Sie können E-Mails später wieder freigeben.',
  policyBack: 'Zurück zum CRM',
  policySettingsDescription:
    'Verwalten Sie die E-Mail-Freigabe und richten Sie die Vertriebspipeline Ihres Teams ein.',
  privacyExcludeThread: 'Thread vom CRM ausschließen',
  privacyThreadExcluded:
    'Ihre Kopie des Threads ist vom CRM ausgeschlossen. Sie können das in den E-Mail-Einstellungen ändern. Die Kopie eines anderen Teammitglieds kann weiterhin freigegeben sein.',
  privacyThreadsTitle: 'Ausgeschlossene Threads',
  privacyThreadsDescription:
    'Nur Ihre Kopie wird ausgeblendet. Wählen Sie im Thread-Menü „Thread vom CRM ausschließen“, um einen Thread hinzuzufügen.',
  privacyNoThreads: 'Keine ausgeschlossenen Threads.',
  privacyThreadNoSubject: '(Kein Betreff)',
  privacyRestoreThread: 'Entfernen',
  privacyRestoreThreadLabel:
    '„{{subject}}“ aus den ausgeschlossenen Threads entfernen',
  privacyIncludeThread: 'Aus den ausgeschlossenen Threads entfernen',
  privacyThreadNotOwned: 'Dieser Thread ist nicht in Ihrem Postfach.',
  privacyThreadNotShared: 'Ihre E-Mails sind nicht für das CRM freigegeben.',
  privacyThreadOtherMailbox:
    'Dieses Postfach ist nicht für das CRM freigegeben.',
  privacyThreadNoTeam:
    'Treten Sie einem Team bei, um E-Mails für das CRM freizugeben.',
  privacyThreadLoading: 'CRM-E-Mail-Freigabe wird geprüft …',
  privacyThreadLoadFailed:
    'Die CRM-E-Mail-Freigabe konnte nicht geprüft werden. Versuchen Sie es erneut.',
  privacyThreadSaving: 'CRM-E-Mail-Freigabe wird gespeichert …',
  privacyThreadsFirst: 'Zurück zur ersten Seite',
  privacyThreadsNext: 'Nächste Seite',

  email: 'E-Mail',
  addEmail: 'E-Mail-Adresse hinzufügen',
  manageContactEmail: 'Optionen für {{email}}',
  contactEmailLabel: 'E-Mail: {{email}}',
  contactEmailSummary: {
    one: 'E-Mail: {{email}} und {{count}} weitere Adresse',
    other: 'E-Mail: {{email}} und {{count}} weitere Adressen',
  },
  makePrimaryContactEmail: 'Als Hauptadresse festlegen',
  makeContactEmailPrimaryNamed: '{{email}} als Hauptadresse festlegen',
  removeContactEmail: 'Entfernen',
  removeContactEmailNamed: '{{email}} entfernen',
  addEmailPlaceholder: 'E-Mail-Adresse hinzufügen',
  savingContact: 'Wird gespeichert …',
  cancel: 'Abbrechen',
  company: 'Unternehmen',
  loadingCompanies: 'Unternehmen werden geladen …',
  retryContact: 'Erneut versuchen',
  addCompany: 'Unternehmen hinzufügen',
  editContactCompany: 'Zugeordnetes Unternehmen ändern',
  noCompany: 'Kein Unternehmen',
  removeCompany: 'Unternehmenszuordnung entfernen',
  removeCompanyTitle: 'Unternehmenszuordnung für diesen Kontakt entfernen?',
  removeCompanyBody:
    'Der Kontakt, sein E-Mail-Verlauf und seine Diskussionen bleiben erhalten. Der Kontakt wird nicht mehr bei diesem Unternehmen angezeigt.',
  contactCompanyLinkedByEmail:
    'Über eine E-Mail-Adresse mit der Domain dieses Unternehmens verknüpft.',
  searchCompanies: 'Unternehmen suchen …',
  contactEditFailed:
    'Die Änderung konnte nicht gespeichert werden. Versuchen Sie es erneut.',
  contactEmailConflict:
    'Diese E-Mail-Adresse ist bereits einem anderen Kontakt in diesem Team zugeordnet.',
  contactEditConflict:
    'Die Änderung steht im Konflikt mit einem vorhandenen Datensatz oder einem archivierten Unternehmen.',
  contactEditUnavailable:
    'Dieser Kontakt oder dieses Unternehmen kann nicht mehr bearbeitet werden.',
  contactEditInvalid:
    'Diese Änderung ist nicht möglich. Prüfen Sie den Wert und versuchen Sie es erneut.',
  domain: 'Domain',
  domains: 'Domains',
  addDomain: 'Domain hinzufügen',
  manageCompanyDomain: 'Optionen für die Domain {{domain}}',
  companyDomainLabel: 'Domain: {{domain}}',
  companyDomainSummary: {
    one: 'Domain: {{domain}} und {{count}} weitere Domain',
    other: 'Domain: {{domain}} und {{count}} weitere Domains',
  },
  removeCompanyDomainNamed: '{{domain}} entfernen',
  companyDomainPlaceholder: 'example.com',
  companyDomainAddHelp:
    'E-Mails und neue Kontakte dieser Domain werden diesem Unternehmen zugeordnet.',
  companyDomainRemoveHelp:
    'Kontakte und der E-Mail-Verlauf bleiben erhalten. Neue E-Mails dieser Domain werden dem Unternehmen nicht mehr zugeordnet.',
  companyDomainTaken:
    'Die Domain gehört bereits zu „{{company}}“. Entfernen Sie sie zuerst dort.',
  companyDomainTakenArchived:
    'Die Domain gehört bereits zu einem archivierten Unternehmen. Ein Team-Admin kann das Unternehmen wiederherstellen oder die Domain dort entfernen.',
  companyDomainInvalid:
    'Diese Domain kann nicht hinzugefügt werden. Geben Sie eine Unternehmensdomain wie example.com ein. Domains privater E-Mail-Anbieter sind nicht zulässig.',
  companyDomainNamesCompany:
    'Das Unternehmen ist nach dieser Domain benannt. Benennen Sie das Unternehmen zuerst um.',
  companyDomainAdminRequired:
    'Für dieses Unternehmen ist die E-Mail-Synchronisierung deaktiviert. Deshalb kann nur ein Team-Admin seine Domains entfernen.',
  companyDomainUnavailable:
    'Dieses Unternehmen kann nicht mehr bearbeitet werden.',

  navigation: 'CRM-Navigation',
  records: 'Datensätze',
  recordsNavigation: 'CRM-Datensätze',
  viewsNavigation: 'CRM-Ansichten',
  companies: 'Unternehmen',
  people: 'Personen',
  salesTasks: 'Vertriebsaufgaben',
  salesEmail: 'Vertriebs-E-Mails',
  salesNotes: 'Vertriebsnotizen',
  salesCalls: 'Vertriebsgespräche',
  searchSalesTasks: 'Vertriebsaufgaben suchen',
  searchSalesEmail: 'Vertriebs-E-Mails suchen',
  searchSalesNotes: 'Vertriebsnotizen suchen',
  searchSalesCalls: 'Vertriebsgespräche suchen',
  pipelines: 'Pipelines',
  pipelineEntryPrivate: 'Private Pipeline',
  pipelineEntryOpen: '„{{name}}“ öffnen',
  pipelineEntryShowMore: {
    one: '{{count}} weiteres anzeigen',
    other: '{{count}} weitere anzeigen',
  },
  pipelineEntryShowLess: 'Weniger anzeigen',
  pipelineEntryEmptyFields: {
    one: '{{count}} leeres Feld',
    other: '{{count}} leere Felder',
  },
  pipelineEntryEmptyFieldsLabel: {
    one: '{{count}} leeres Feld: {{names}}',
    other: '{{count}} leere Felder: {{names}}',
  },
  pipelineEntryEmpty: 'Leer',
  pipelinesNavigation: 'CRM-Pipelines',
  newPipeline: 'Neue Pipeline',
  pipelineTeam: 'Team',
  pipelinePrivate: 'Privat',
  loadingPipelines: 'Pipelines werden geladen …',
  pipelinesLoadFailed:
    'Pipelines konnten nicht geladen werden. Erneut versuchen',
  addToPipeline: 'Zu Pipeline hinzufügen',
  addToPipelineNoCompanyPipelines: 'Noch keine Pipelines für Unternehmen',
  addToPipelineNoContactPipelines: 'Noch keine Pipelines für Kontakte',
  addToPipelineReadOnly:
    'Sie können dieser Pipeline keine Datensätze hinzufügen',
  addToPipelineBack: 'Zurück zu den Pipelines',
  addToPipelineContactAlreadyIn:
    'Dieser Kontakt ist bereits in dieser Pipeline',
  addToPipelineInStages: 'In {{stages}}',
  addToPipelineIn: 'Bereits in dieser Pipeline',
  addToPipelineLoadingStages: 'Phasen werden geladen …',
  addToPipelineStagesFailed: 'Phasen konnten nicht geladen werden',
  addToPipelineFormFailed:
    '„{{pipeline}}“ konnte nicht geöffnet werden. Versuchen Sie es erneut.',
  addToPipelineNoStages: 'Zu „{{pipeline}}“ hinzufügen',
  addToPipelineUncertain:
    'Das Hinzufügen zu „{{pipeline}}“ konnte nicht bestätigt werden. Prüfen Sie die Karte „Pipelines“, bevor Sie es erneut versuchen.',
  addedToPipeline: 'Zu „{{pipeline}}“ hinzugefügt',
  addedToPipelineStage: 'Zu „{{pipeline}}“ in Phase „{{stage}}“ hinzugefügt',
  lists: 'Listen',
  listsNavigation: 'Unternehmenslisten',
  newList: 'Neue Liste',
  toolsNavigation: 'CRM-Werkzeuge',
  import: 'Importieren',
  export: 'Exportieren',
  settings: 'Einstellungen',
  settingsLabel: 'CRM-Einstellungen',
  pipelineTrack: 'Eintragstyp',
  pipelineTrackChoice: 'Eintragstyp: {{choice}}',
  pipelineTrackCompanies: 'Unternehmen',
  pipelineTrackContacts: 'Kontakte',
  pipelineTrackGeneric: 'Allgemein',
  pipelineTrackCompaniesDescription:
    'Eine Zeile pro Unternehmen, etwa für Verkaufschancen, Kundenkonten oder Partner.',
  pipelineTrackContactsDescription:
    'Eine Zeile pro Person, etwa für die Personalsuche, Kontaktaufnahme oder Nachverfolgung.',
  pipelineTrackGenericDescription:
    'Sie benennen die Zeilen selbst. Sie sind nicht mit Unternehmen oder Kontakten verknüpft.',
  addEntry: 'Eintrag hinzufügen',
  customerContact: 'Kunde oder Kontakt',
  searchCustomerContact: 'Kunden und Kontakte suchen …',
  noCustomerContactFound: 'Keine Kunden oder Kontakte gefunden',
  stageRequirements: 'Pflichtfelder je Phase',
  stageRequirementsDescription:
    'Wählen Sie die Felder aus, die ausgefüllt sein müssen, bevor eine Verkaufschance in diese Phase wechseln kann.',
  stageField: 'Phasenfeld',
  chooseStageField: 'Phasenfeld auswählen',
  requiredStage: 'Phase mit Pflichtfeldern',
  chooseStage: 'Phase auswählen',
  stageOptionRequired:
    'Fügen Sie zuerst in einem Einfachauswahlfeld eine Option für die Phase hinzu.',
  stageRequirementsLifecycle:
    'Beim Umbenennen bleiben die Anforderungen erhalten. Wenn Sie eine Phase oder ein Feld löschen, entfallen die zugehörigen Anforderungen. Bestehende Verkaufschancen bleiben in ihrer Phase.',
  stageRequirementsSaveFailed:
    'Die Anforderungen konnten nicht gespeichert werden. Ihre Auswahl bleibt erhalten. Versuchen Sie es erneut.',
  savingRequirements: 'Wird gespeichert …',
  saveRequirements: 'Anforderungen speichern',
  privacyTeamTitle: 'Gesperrte Domains',
  privacyPersonalTitle: 'Meine gesperrten Domains',
  privacyTeamDescription:
    'Blendet für das gesamte Team alle bisherigen und künftigen freigegebenen Threads mit Personen aus diesen Domains oder deren Subdomains aus. Nur Admins können eine Domain entfernen.',
  privacyPersonalDescription:
    'Funktioniert wie die Liste gesperrter Domains des Teams, gilt aber nur für Ihre E-Mails. Die Kopie eines anderen Teammitglieds kann weiterhin freigegeben sein.',
  privacyNoDomains: 'Keine Domains gesperrt.',
  privacyRemove: 'Entfernen',
  privacyRemoveDomain: '{{domain}} entfernen',
  privacyOpenArchivedCompany: 'Unternehmen öffnen',
  privacyOpenArchivedCompanyLabel:
    'Archiviertes Unternehmen für {{domain}} öffnen',
  privacyArchivedCompanyConflict:
    'Das Unternehmen dieser Domain ist archiviert. Stellen Sie das Unternehmen wieder her, bevor Sie die Domain entfernen.',
  privacyTeamDomainLabel: 'Domain, die für das Team gesperrt werden soll',
  privacyPersonalDomainLabel:
    'Domain, die für meine E-Mails gesperrt werden soll',
  privacyDomainPlaceholder: 'example.com',
  privacyCompanyMailboxDomain:
    'E-Mails mit Kollegen der eigenen Unternehmensdomain des Postfachs werden im CRM bereits ausgeblendet. Wenn Sie diese Domain sperren, werden alle E-Mails dieses Postfachs ausgeblendet.',
  privacyPersonalMailboxDomain:
    'Wenn Sie diese Domain sperren, werden alle E-Mails eines verbundenen Postfachs im CRM ausgeblendet.',
  privacyAddDomain: 'Domain hinzufügen',
  privacyLoadFailed: 'Die E-Mail-Einstellungen konnten nicht geladen werden.',
  privacyLoading: 'E-Mail-Einstellungen werden geladen …',
  privacyRetry: 'Erneut versuchen',
  privacyContributionTitle: 'Ihre E-Mail-Freigabe',
  privacyConnect: 'Kein Postfach verbunden',
  privacyConnectEmail: 'Postfach verbinden',
  privacyOn: 'Freigabe an',
  privacyOff: 'Freigabe aus',
  privacyConsentDescription:
    'Ihr Team erhält Zugriff auf den vollständigen Inhalt aller bisherigen und künftigen E-Mails aus diesem Postfach, außer bei gesperrten Threads. Wenn Sie die Freigabe später beenden, können Sie die Unternehmen und Personen entfernen, die nur dieses Postfach hinzugefügt hat. Prüfen Sie zuerst unten beide Listen gesperrter Domains.',
  privacyStopDescription:
    'Wenn Sie die Freigabe beenden, werden Ihre E-Mails aus dem CRM zurückgezogen. Anschließend können Sie die Unternehmen und Personen entfernen, die nur Ihr Postfach hinzugefügt hat.',
  privacyReviewBlacklists:
    'Prüfen Sie unten beide Listen gesperrter Domains, bevor Sie E-Mails freigeben.',
  privacyStop: 'Freigabe meiner E-Mails beenden',
  privacyShare: 'Meine E-Mails für das CRM freigeben',
  privacyBanner: 'Ihre E-Mails sind nicht für das CRM freigegeben.',
  privacyReview: 'Prüfen und zustimmen',
  privacyDialogTitle: 'Ihre E-Mails für das CRM freigeben',
  privacyClose: 'Schließen',
  privacyCompanySettings: 'Einstellungen zur E-Mail-Freigabe',
  privacyCompanyDescription:
    'Verwalten Sie die Freigabe Ihres Postfachs und die ausgeschlossenen Domains. Wenn Sie E-Mails ausschließen, bleiben die Datensätze von Unternehmen und Kontakten erhalten.',
  privacyUpdateFailed: 'CRM-E-Mail-Einstellungen konnten nicht geändert werden',
  privacyRefreshFailed:
    'Ihre E-Mail-Einstellungen wurden gespeichert, aber einige Ansichten konnten nicht aktualisiert werden. Laden Sie die Seite neu, um den aktuellen Stand zu sehen.',
  mergeWith: 'Zusammenführen mit …',
  mergeCompanies: 'Unternehmen zusammenführen',
  mergeButton: 'Zusammenführen',
  mergePickTitle: 'Mit einem anderen Unternehmen zusammenführen',
  mergePickDescription:
    'Wählen Sie die Einträge aus, die dasselbe Unternehmen wie „{{name}}“ bezeichnen.',
  mergeSearchLabel: 'Unternehmen suchen',
  mergeSearchPlaceholder: 'Nach Name oder Domain suchen',
  mergeNoMatches: 'Keine weiteren passenden Unternehmen.',
  mergeSearchFailed: 'Die Unternehmenssuche ist fehlgeschlagen.',
  mergeTooMany: {
    one: 'Sie können höchstens {{count}} Unternehmen auf einmal zusammenführen.',
    other:
      'Sie können höchstens {{count}} Unternehmen auf einmal zusammenführen.',
  },
  mergeKeepTitle: 'Unternehmen zusammenführen',
  mergeKeepDescription:
    'Wählen Sie das Unternehmen aus, das bestehen bleibt. Es behält seinen Namen, seine Hauptdomain und seine Werte. Alles Übrige wird dorthin übertragen.',
  mergeKeepLabel: 'Unternehmen, das bestehen bleibt',
  mergeContinue: 'Weiter',
  mergeReviewAction: 'Zusammenführung prüfen',
  mergeReviewTitle: 'Mit „{{name}}“ zusammenführen',
  mergeReviewDescription: {
    one: '{{names}} entfällt als eigener Eintrag. Links dorthin öffnen „{{name}}“.',
    other:
      '{{names}} entfallen als eigene Einträge. Links dorthin öffnen „{{name}}“.',
  },
  mergeDomains: 'Domains',
  mergePrimary: 'Hauptdomain',
  mergeMovesTo: 'Wird nach „{{name}}“ übertragen',
  mergeMovesNothing: 'Mit diesem Unternehmen ist nichts Weiteres verknüpft.',
  mergeMovePeople: { one: '{{count}} Person', other: '{{count}} Personen' },
  mergeMoveEntries: {
    one: '{{count}} Pipeline-Eintrag',
    other: '{{count}} Pipeline-Einträge',
  },
  mergeMoveLinks: {
    one: '{{count}} verknüpftes Element',
    other: '{{count}} verknüpfte Elemente',
  },
  mergeMoveMessages: {
    one: '{{count}} Diskussionsnachricht',
    other: '{{count}} Diskussionsnachrichten',
  },
  mergePipelines: 'Pipelines',
  mergeSharedPipeline: {
    one: '{{pipeline}}: {{count}} Eintrag nach der Zusammenführung',
    other:
      '{{pipeline}}: {{count}} getrennte Einträge nach der Zusammenführung',
  },
  mergeConflicts: 'Abweichende Werte',
  mergeConflictKept: 'Beibehalten',
  mergeConflictDropped: 'Verworfen',
  mergeConflictValue: 'Ein Wert',
  mergeEmailSync: 'E-Mail-Synchronisierung',
  mergeSyncOn: 'Bleibt für „{{name}}“ aktiviert',
  mergeSyncOff: 'Bleibt für „{{name}}“ deaktiviert',
  mergeSyncKeptOut: 'E-Mails von {{domains}} bleiben ausgeschlossen',
  mergeSharing: 'E-Mail-Freigabe der Teammitglieder',
  mergeSharingDescription: {
    one: '{{count}} Teammitglied gibt E-Mails eines Unternehmens frei, das zusammengeführt wird.',
    other:
      '{{count}} Teammitglieder geben E-Mails eines Unternehmens frei, das zusammengeführt wird.',
  },
  mergeSharingLabel: 'Freigabe der Teammitglieder',
  mergeSharingKeep: 'Dieselben E-Mails weiterhin freigeben',
  mergeSharingStop: 'Freigabe dieser E-Mails beenden',
  mergeSharingTooLarge:
    'Um die Freigabe beizubehalten, wären mehr Regeln nötig als zulässig.',
  mergeUndoWarning: 'Das lässt sich nicht rückgängig machen.',
  mergeConfirm: {
    one: '{{count}} Unternehmen zusammenführen',
    other: '{{count}} Unternehmen zusammenführen',
  },
  mergeMerging: 'Wird zusammengeführt …',
  mergeSameAddressTitle: 'Zwei Personen haben dieselbe E-Mail-Adresse',
  mergeSameAddressBody:
    'Pro Unternehmen darf jede Adresse nur einmal vorkommen. Beim Zusammenführen von Unternehmen werden Personen nicht zusammengeführt. Entfernen Sie bei einer der Personen die Unternehmenszuordnung und versuchen Sie es erneut.',
  mergeSameAddressPerson: '{{name}} ({{address}}) bei {{company}}',
  mergeArchived: 'Archiviert',
  mergeBlockedTitle:
    'Diese Unternehmen können noch nicht zusammengeführt werden',
  mergeNothingChanged: 'Es wurde nichts geändert.',
  mergeStale: 'Seit der Prüfung hat sich etwas geändert. Prüfen Sie es erneut.',
  mergeUnconfirmed:
    'Die Zusammenführung konnte nicht bestätigt werden. Wiederholen Sie den Vorgang, um ihn abzuschließen. Er wird nicht doppelt ausgeführt.',
  mergeAvailabilityUnknown:
    'Es konnte nicht geprüft werden, ob Zusammenführungen für Ihr Team aktiviert sind. Versuchen Sie es erneut.',
  mergeReviewUnanswered:
    'Die Zusammenführungsvorschau konnte nicht geladen werden. Versuchen Sie es erneut.',
  mergeWaitingForConnection:
    'Sie sind offline. Sobald Sie wieder online sind, wird die Zusammenführung abgeschlossen. Sie können dieses Fenster schließen.',
  mergeHeld:
    'Das Senden der Anfrage dauert länger als üblich. Die Zusammenführung läuft von selbst weiter. Sie können dieses Fenster schließen.',
  mergeNotFinished:
    'Die Zusammenführung mit „{{name}}“ wurde nicht abgeschlossen. {{reason}}',
  mergeUnconfirmedClosed:
    'Die Zusammenführung mit „{{name}}“ konnte nicht bestätigt werden. Wenn die Einträge weiterhin getrennt angezeigt werden, führen Sie sie erneut zusammen.',
  mergeStaleClosed:
    'Seit der Prüfung hat sich etwas geändert. Starten Sie die Zusammenführung erneut.',
  mergeRefusePermission:
    'Nur Team-Admins und Team-Inhaber können Unternehmen zusammenführen.',
  mergeRefuseUnavailable:
    'Ihr Team kann noch keine Unternehmen zusammenführen.',
  mergeRefuseMissing: 'Eines dieser Unternehmen existiert nicht mehr.',
  mergeRefuseArchived:
    'Eines dieser Unternehmen ist archiviert. Stellen Sie es zuerst wieder her.',
  mergeRefuseMerged:
    'Eines dieser Unternehmen wurde bereits mit einem anderen zusammengeführt.',
  mergeRefuseTooLarge:
    'Um die Freigabe der Teammitglieder beizubehalten, wären mehr Regeln nötig als zulässig. Wählen Sie die Option zum Beenden der Freigabe.',
  mergeRefuseGeneric: 'Diese Unternehmen konnten nicht zusammengeführt werden.',
  mergeDone: 'Unternehmen zusammengeführt',
  mergeDoneDetail: {
    one: '{{names}} gehört jetzt zu „{{name}}“.',
    other: '{{names}} gehören jetzt zu „{{name}}“.',
  },
  mergeOpen: 'Öffnen',
  mergePeople: 'Personen zusammenführen',
  mergePeoplePickTitle: 'Mit einer anderen Person zusammenführen',
  mergePeoplePickDescription:
    'Wählen Sie die Einträge aus, die dieselbe Person wie „{{name}}“ bezeichnen.',
  mergePeopleSearchLabel: 'Personen suchen',
  mergePeopleSearchPlaceholder: 'Nach Name oder E-Mail-Adresse suchen',
  mergePeopleNoMatches: 'Keine weiteren passenden Personen.',
  mergePeopleSearchFailed: 'Die Personensuche ist fehlgeschlagen.',
  mergePeopleTooMany: {
    one: 'Sie können höchstens {{count}} Person auf einmal zusammenführen.',
    other: 'Sie können höchstens {{count}} Personen auf einmal zusammenführen.',
  },
  mergePeopleKeepTitle: 'Personen zusammenführen',
  mergePeopleKeepDescription:
    'Wählen Sie die Person aus, deren Eintrag bestehen bleibt. Der Name, das Unternehmen, die Hauptadresse und die Werte bleiben erhalten. Alles Übrige wird in diesen Eintrag übertragen.',
  mergePeopleKeepLabel: 'Person, deren Eintrag bestehen bleibt',
  mergePeopleReviewDescription: {
    one: '{{names}} entfällt als eigener Eintrag. Links dorthin öffnen „{{name}}“.',
    other:
      '{{names}} entfallen als eigene Einträge. Links dorthin öffnen „{{name}}“.',
  },
  mergeAddresses: 'Adressen',
  mergePeopleMovesNothing: 'Mit diesem Eintrag ist nichts Weiteres verknüpft.',
  mergePeopleSharingDescription: {
    one: '{{count}} Teammitglied gibt E-Mails einer Person frei, die zusammengeführt wird.',
    other:
      '{{count}} Teammitglieder geben E-Mails einer Person frei, die zusammengeführt wird.',
  },
  mergePeopleConfirm: {
    one: '{{count}} Person zusammenführen',
    other: '{{count}} Personen zusammenführen',
  },
  mergeDifferentCompaniesTitle:
    'Einige dieser Personen sind anderen Unternehmen zugeordnet',
  mergeDifferentCompaniesBody:
    'Personen mit einer geschäftlichen oder ohne E-Mail-Adresse können beim Zusammenführen nicht das Unternehmen wechseln. Führen Sie zuerst die Unternehmen zusammen oder behalten Sie einen Eintrag, der demselben Unternehmen zugeordnet ist.',
  mergeDifferentCompaniesPerson: '{{name}} bei {{company}}',
  mergePeopleBlockedTitle:
    'Diese Personen können noch nicht zusammengeführt werden',
  mergePeopleRefusePermission:
    'Nur Team-Admins und Team-Inhaber können Personen zusammenführen.',
  mergePeopleRefuseUnavailable:
    'Ihr Team kann noch keine Personen zusammenführen.',
  mergePeopleRefuseMissing: 'Eine dieser Personen existiert nicht mehr.',
  mergePeopleRefuseArchived:
    'Eine dieser Personen ist archiviert. Stellen Sie ihren Eintrag zuerst wieder her.',
  mergePeopleRefuseMerged:
    'Eine dieser Personen wurde bereits mit einer anderen zusammengeführt.',
  mergePeopleRefuseGeneric:
    'Diese Personen konnten nicht zusammengeführt werden.',
  mergePeopleDone: 'Personen zusammengeführt',
  mergePeopleDoneDetail: {
    one: '{{names}} wurde mit „{{name}}“ zusammengeführt.',
    other: '{{names}} wurden mit „{{name}}“ zusammengeführt.',
  },
  stagesResetConfirm: 'Zurücksetzen',
  policyActionStoppedByAdmin: 'Von einem Team-Admin beendet',
  emailSharingStoppedByAdminBody:
    'Ein Team-Admin hat die Freigabe Ihrer E-Mails für das CRM beendet. Sie können sie in den CRM-Einstellungen erneut freigeben.',
  emailSharingStoppedByAdminTrashedBody:
    'Ein Team-Admin hat die Freigabe Ihrer E-Mails für das CRM beendet und die {{records}}, die nur Ihr Postfach hinzugefügt hat, in den Papierkorb verschoben, wo Admins sie wiederherstellen können. Sie können Ihre E-Mails in den CRM-Einstellungen erneut freigeben.',
  linkedin: 'LinkedIn',
  addLinkedin: 'LinkedIn hinzufügen',
  editLinkedin: 'LinkedIn bearbeiten',
  removeLinkedin: 'LinkedIn entfernen',
  openLinkedin: 'LinkedIn öffnen',
  saveLinkedin: 'Speichern',
  linkedinPlaceholder: 'linkedin.com/in/name',
  linkedinInvalid:
    'Geben Sie einen LinkedIn-Profillink ein, z. B. linkedin.com/in/name.',
  removalCompanies: {
    one: '{{count}} Unternehmen',
    other: '{{count}} Unternehmen',
  },
  removalPeople: {
    one: '{{count}} Person',
    other: '{{count}} Personen',
  },
  removalCompaniesAndPeople: '{{companies}} und {{people}}',
  removalOwnTitle:
    'Auch die {{records}} entfernen, die nur Ihr Postfach hinzugefügt hat?',
  removalOwnBody:
    'Sie bleiben 30 Tage im Papierkorb unter Einstellungen → CRM. Datensätze, die jemand bearbeitet hat oder die auch ein anderes Postfach gefunden hat, bleiben im CRM.',
  removalAdminTitle:
    'Die {{records}} entfernen, die nur {{mailbox}} hinzugefügt hat?',
  removalAdminBody:
    'Sie bleiben 30 Tage im Papierkorb. Datensätze, die jemand bearbeitet hat oder die auch ein anderes Postfach gefunden hat, bleiben im CRM.',
  removalStopsSharing:
    'Dadurch wird auch die Freigabe dieses Postfachs beendet.',
  removalArchivedCompanies: {
    one: 'Darunter ist {{count}} archiviertes Unternehmen. E-Mails von seinen Domains können es erneut hinzufügen.',
    other:
      'Darunter sind {{count}} archivierte Unternehmen. E-Mails von ihren Domains können sie erneut hinzufügen.',
  },
  removalChanged:
    'Was dieses Postfach hinzugefügt hat, hat sich seit der Rückfrage geändert. Dies sind die neuen Zahlen.',
  removalUnconfirmed:
    'Das Entfernen konnte nicht bestätigt werden. Entfernen Sie erneut, um es abzuschließen; nichts wird doppelt entfernt.',
  removalRemove: 'Entfernen',
  removalKeep: 'Behalten',
  removalDone: '{{records}} in den Papierkorb verschoben.',
  removalNothing:
    'Es gibt nichts mehr zu entfernen, das nur dieses Postfach hinzugefügt hat.',
  removalFailed:
    'Diese Datensätze konnten nicht entfernt werden. Versuchen Sie es erneut.',
  removalCheckFailed:
    'Es konnte nicht geprüft werden, was dieses Postfach hinzugefügt hat. Versuchen Sie es erneut.',
  removalChecking: 'Es wird geprüft, was nur Ihr Postfach hinzugefügt hat…',
  removalUnavailable:
    'Die Datensätze dieses Postfachs können nicht mehr entfernt werden.',
  sharedMailboxesTitle: 'Freigegebene Postfächer',
  sharedMailboxSharing: 'Für das CRM freigegeben',
  sharedMailboxStopped: 'Freigabe beendet',
  sharedMailboxOptions: 'Optionen für {{name}}',
  sharedMailboxRemove: 'Entfernen, was dieses Postfach hinzugefügt hat…',
  sharedMailboxesLoadFailed:
    'Freigegebene Postfächer konnten nicht geladen werden.',
  trashTitle: 'Papierkorb',
  trashFrom: 'Aus {{mailbox}}',
  trashSummary:
    '{{records}} · Am {{removed}} von {{name}} entfernt · Endgültig gelöscht am {{purge}}',
  trashView: 'Anzeigen',
  trashViewLabel:
    'Die am {{removed}} aus {{mailbox}} entfernten {{records}} anzeigen',
  trashRestoreAll: 'Alle wiederherstellen',
  trashRestoreAllLabel:
    'Alle wiederherstellen: {{records}}, am {{removed}} aus {{mailbox}} entfernt',
  trashRestore: 'Wiederherstellen',
  trashRestoreLabel: '{{name}} wiederherstellen',
  trashLoadFailed: 'Der Papierkorb konnte nicht geladen werden.',
  trashDetailDescription: '{{records}} · Endgültig gelöscht am {{purge}}.',
  trashCompanies: 'Unternehmen',
  trashPeople: 'Personen',
  trashArchived: 'Archiviert',
  trashUnlisted: {
    one: '{{count}} weiterer Datensatz wird nicht angezeigt. „Alle wiederherstellen“ stellt ihn ebenfalls wieder her.',
    other:
      '{{count}} weitere Datensätze werden nicht angezeigt. „Alle wiederherstellen“ stellt sie ebenfalls wieder her.',
  },
  trashGone: 'Diese Entfernung ist nicht mehr im Papierkorb.',
  trashRestored: '{{records}} wiederhergestellt.',
  trashRestoredUncounted: 'Wiederhergestellt.',
  trashSkipped:
    '{{records}} wurden nicht wiederhergestellt, weil ihre Domain oder Adresse bereits wieder im CRM ist.',
  trashRestoreFailed:
    'Wiederherstellen fehlgeschlagen. Versuchen Sie es erneut.',
  mergeSameAddressPeopleBlocked:
    'Beim Zusammenführen dieser Unternehmen werden auch Personen mit derselben Adresse zusammengeführt, aber einige davon können noch nicht zusammengeführt werden.',
  mergePeopleGroupArchived:
    'Stellen Sie {{names}} wieder her, um sie mit diesen Unternehmen zusammenzuführen.',
  mergeRestorePeople: 'Wiederherstellen',
  mergeRestorePeopleLabel: '{{names}} wiederherstellen',
  mergeRestoreFailed:
    '{{names}} konnte nicht wiederhergestellt werden. Versuchen Sie es erneut.',
  mergePeopleGroupTooMany: {
    one: '{{count}} Person nutzt {{address}}, mehr als eine Zusammenführung erlaubt ({{max}}).',
    other:
      '{{count}} Personen teilen sich {{address}}, mehr als eine Zusammenführung erlaubt ({{max}}).',
  },
  mergePeopleTooManyGroups: {
    one: '{{count}} Personengruppe teilt sich Adressen über diese Unternehmen hinweg, mehr als eine Zusammenführung erlaubt ({{max}}). Führen Sie weniger Unternehmen gleichzeitig zusammen.',
    other:
      '{{count}} Personengruppen teilen sich Adressen über diese Unternehmen hinweg, mehr als eine Zusammenführung erlaubt ({{max}}). Führen Sie weniger Unternehmen gleichzeitig zusammen.',
  },
  mergePeopleGroupsTitle: 'Personen in mehreren dieser Unternehmen',
  mergePeopleGroupsBody:
    'Jede Gruppe teilt sich eine E-Mail-Adresse, daher macht die Zusammenführung sie zu einer Person. Wählen Sie, wen Sie behalten möchten.',
  mergePeopleGroupKeepLabel: 'Person, die für {{address}} behalten wird',
  mergePeopleGroupPerson: '{{name}} bei {{company}}',
  mentionContactNotFound: 'Diese Person ist nicht in Ihrem CRM.',
  mentionCompanyNotFound: 'Dieses Unternehmen ist nicht in Ihrem CRM.',
  mentionContactLookupFailed: 'Diese Person konnte nicht geöffnet werden.',
  mentionCompanyLookupFailed:
    'Dieses Unternehmen konnte nicht geöffnet werden.',
  mentionContactCardHint: 'Klicken, um Kontaktdetails anzuzeigen',
  mentionCompanyCardHint: 'Klicken, um Unternehmensdetails anzuzeigen',
} satisfies NonNullable<PartialDictionary['crm']>;
