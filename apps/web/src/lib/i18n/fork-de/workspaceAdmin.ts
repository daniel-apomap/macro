export default {
  mcpApiKeyHint:
    'Legen Sie unter „API-Schlüssel“ einen Schlüssel an und setzen Sie ihn statt YOUR_API_KEY ein. Der Client handelt in Ihrem Namen und mit Ihren Rechten, bis Sie den Schlüssel löschen.',
  employees: 'Mitarbeitende',
  createEmployee: 'Mitarbeitende anlegen',
  offboard: 'Arbeitsbereichszugriff sperren',
  offboardDescription:
    'Anmeldung für {{email}} im Arbeitsbereich sperren und die Person aus dem Team entfernen? Sitzungen werden beendet, persönliche API-Schlüssel und eigene Besprechungslinks widerrufen, Postfach und Kalender getrennt. Dateien und Nachrichten bleiben erhalten. Laufende Anrufe können fortgesetzt werden und bereits ausgestellte Zugangstoken gültig bleiben. Nur der Betreiber kann den Zugriff wiederherstellen.',
  offboardDone: 'Zugriff auf den Arbeitsbereich für {{email}} gesperrt.',
  offboardPending:
    'Zugriff für {{email}} gesperrt. Bitten Sie den Betreiber, die ausstehenden Schritte einschließlich laufender Anrufe zu prüfen.',
  offboardFailed:
    'Die Sperrung konnte nicht bestätigt werden. Prüfen Sie die Mitgliederliste und lassen Sie den Zugriff vom Betreiber prüfen.',
  employeeFirstName: 'Vorname',
  employeeEmailHint: 'Die Anmeldecodes werden an diese Adresse gesendet.',
  employeeLastName: 'Nachname',
  employeeFailed:
    'Einrichtung fehlgeschlagen. Prüfen Sie die Einstellungen und versuchen Sie es erneut.',
  employeeNameRequired: 'Geben Sie einen Vor- und Nachnamen ein',
  employeeInvalidTeam: 'Ungültiges Team',
  employeeNotManageable: 'Sie können diese Person nicht verwalten',
  employeeMembershipChanged:
    'Die Teammitgliedschaft der Person hat sich geändert',
  employeeChanged: 'Die Daten der Person wurden zwischenzeitlich geändert',
  employeeInvalidRole: 'Ungültige Rolle oder ungültiger Zugriff',
  employeeAdminOwnerOnly: 'Nur der Team-Inhaber kann Administratoren anlegen',
  employeeExists: 'Diese Person ist bereits angelegt',
  employeeLoginUnfinished:
    'Die Person wurde angelegt, aber die Einrichtung der Anmeldung wurde nicht abgeschlossen. Versuchen Sie es erneut oder öffnen Sie „Postfach und Kalender“ in der Zeile der Person.',
  employeeAddressUnavailable: 'Diese Adresse ist nicht verfügbar',
  employeeCreateForbidden: 'Sie dürfen keine Mitarbeitenden anlegen',
  employeeAppPasswordRequired:
    'Geben Sie ein vom Anbieter ausgestelltes App-Passwort ein',
  employeeInvalidProvider: 'Ungültiger Anbieter oder ungültige Kalenderadresse',
  employeeCalendarUrlProvider:
    'Verwenden Sie die CalDAV-Adresse des Kalenders vom ausgewählten EU-Anbieter',
  employeeInboxCheckFailed:
    'Prüfung des Posteingangs fehlgeschlagen. Prüfen Sie den IMAP-Zugriff und das App-Passwort für E-Mail.',
  employeeOutgoingCheckFailed:
    'Prüfung des Postausgangs fehlgeschlagen. Prüfen Sie den SMTP-Zugriff und das App-Passwort für E-Mail.',
  employeeCalendarCheckFailed:
    'Prüfung des Kalenders fehlgeschlagen. Prüfen Sie die Kalenderadresse, das App-Passwort und die Schreibberechtigung.',
  employeeEncryptionMissing:
    'Die Verschlüsselung der Zugangsdaten ist nicht eingerichtet',
  employeeCalendarNotFound:
    'Kein eindeutiger beschreibbarer Kalender gefunden. Geben Sie die CalDAV-Adresse des Kalenders vom Anbieter ein.',
  manageConnection: 'Postfach und Kalender',
  managedByAdministrator:
    'Die Administration Ihres Arbeitsbereichs verwaltet Ihr Postfach und Ihren Kalender unter „Mitarbeitende“.',
  retryEmployeeLogin: 'Einrichtung der Anmeldung abschließen',
  employeePerson: 'Person',
  employeeAccess: 'Zugriff',
  crmAccessDescription: 'Kunden, Unternehmen und Deals.',
  adminCrmAccess: 'Administratoren haben immer CRM-Zugriff.',
  connectionProvider: 'Postfach und Kalender',
  configureLater: 'Später einrichten',
  configureLaterDescription:
    'Postfach und Kalender später in der Zeile der Person hinzufügen, sobald sie bestehen.',
  providerServers: 'Verbindet mit {{servers}}',
  savedConnection: 'Verbunden mit {{provider}}',
  replaceConnection:
    'Wählen Sie einen Anbieter, um die gespeicherte Verbindung zu ersetzen.',
  connectionLoading: 'Gespeicherte Verbindung wird geladen…',
  connectionLoadFailed:
    'Die gespeicherte Verbindung konnte nicht geladen werden.',
  loginPending:
    'Die Anmeldung dieser Person im Arbeitsbereich ist noch nicht fertig eingerichtet.',
  connectionHint:
    'Verwenden Sie das bestehende Postfach der Person unter dieser Geschäftsadresse. Geben Sie App-Passwörter statt des Kontopassworts ein. Macro prüft Posteingang, Postausgang und Schreibzugriff auf den Kalender vor dem Speichern.',
  mailAppPassword: 'App-Passwort für E-Mail',
  calendarCollection: 'Kalenderadresse (CalDAV)',
  separateCalendarPassword:
    'Für den Kalender ein anderes App-Passwort verwenden',
  calendarAppPassword: 'App-Passwort für den Kalender',
  verifySave: 'Prüfen und speichern',
  invitationHint:
    'Nach dem Anlegen sendet Macro der Person eine Einladung mit dem Anmeldelink per E-Mail. Die Anmeldung erfolgt ohne Passwort mit einem einmaligen Code, der an diese Adresse gesendet wird.',
  resendInvitation: 'Einladung erneut senden',
  invitationSent: 'Einladung an {{email}} gesendet',
  invitationNotSent:
    'Die Person wurde angelegt, aber die Einladung an {{email}} konnte nicht gesendet werden.',
  invitationLoginPending:
    'Schließen Sie zuerst die Einrichtung der Anmeldung ab, bevor Sie eine Einladung senden.',
  invitationRateLimited:
    'Gerade wurde eine Einladung gesendet. Warten Sie eine Minute, bevor Sie sie erneut senden.',
  invitationDeliveryFailed:
    'Die Einladung konnte nicht gesendet werden. Versuchen Sie es später erneut.',
  employeesDescription: 'Mitarbeitende und Einladungen für {{team}}.',
  inviteEmployee: 'Mitarbeitende einladen',
  addAddress: 'Weitere Adresse hinzufügen',
  sendInvitations: {
    one: 'Einladung senden',
    other: '{{count}} Einladungen senden',
  },
  invitationScope:
    'Senden Sie die Teameinladung an eine bestehende geschäftliche E-Mail-Adresse. Zum Annehmen ist ein Konto im Arbeitsbereich nötig. Es wird weder ein Postfach noch ein Kalender angelegt.',
  employeeCrmAccess: 'CRM-Zugriff für {{email}} erlauben',
  featuresDescription:
    'Schalten Sie optionale Funktionen für alle in diesem Arbeitsbereich ein oder aus. Eine Änderung gilt für jede Person, sobald sie die App das nächste Mal öffnet oder neu lädt.',
  featuresReload: 'Änderungen durch Neuladen anzeigen',
  featuresReloadDescription:
    'In allen geöffneten Fenstern bleiben die bisherigen Funktionen aktiv, bis die Fenster neu geladen werden.',
  featuresLoading: 'Funktionen werden geladen …',
  featuresLoadFailed:
    'Die Funktionen des Arbeitsbereichs konnten nicht geladen werden',
  featuresLoadFailedDescription:
    'Bis die Funktionen geladen sind, gelten für alle die Standardeinstellungen dieser Version.',
  featureChangeFailed: '„{{feature}}“ konnte nicht geändert werden',
  featureDefaultOn:
    'Für diesen Arbeitsbereich festgelegt. Standardmäßig aktiviert.',
  featureDefaultOff:
    'Für diesen Arbeitsbereich festgelegt. Standardmäßig deaktiviert.',
  featureResetLabel: '„{{feature}}“ auf die Standardeinstellung zurücksetzen',
  ganttLabel: 'Gantt-Zeitleiste',
  ganttDescription:
    'Aufgaben und Projekte anhand ihrer Termine auf einer Zeitleiste anzeigen.',
  recentViewLabel: 'Ansicht „Zuletzt“',
  recentViewDescription:
    'Die Ansicht „Zuletzt“ hinzufügen. Dort sehen Sie, was Sie zuletzt geändert haben.',
  documentHistoryLabel: 'Dokumentverlauf',
  documentHistoryDescription:
    'Frühere Versionen eines Markdown-Dokuments über das Menü in der Desktopansicht öffnen.',
  carouselCreateLabel: 'Karussell für das Menü „Erstellen“',
  carouselCreateDescription:
    'Wählen Sie in einem Karussell statt in der detaillierten Liste aus, was Sie erstellen möchten.',
  chatSectionsLabel: 'Chat-Abschnitte',
  chatSectionsDescription:
    'Die Chat-Seitenleiste in Favoriten, Direktnachrichten und Kanäle unterteilen.',
  chatSectionResizeLabel: 'Chat-Abschnitte mit verstellbarer Größe',
  chatSectionResizeDescription:
    'Ändern Sie die Größe der Abschnitte in der Chat-Seitenleiste durch Ziehen, wenn die Abschnitte aktiviert sind.',
  chatThreadsLabel: 'Tab „Threads“ im Chat',
  chatThreadsDescription:
    'Dem Chat einen Tab „Threads“ hinzufügen, der Threads nach Unterhaltung auflistet.',
  taskStartDateLabel: 'Startdaten',
  taskStartDateDescription:
    'Ein Startdatum für Aufgaben und Projekte festlegen.',
  taskTemplatesLabel: 'Aufgabenvorlagen',
  taskTemplatesDescription:
    'Beim Erstellen von Aufgaben persönliche Vorlagen und Teamvorlagen speichern und wiederverwenden.',
  entityAppearanceLabel: 'Farben und Symbole',
  entityAppearanceDescription:
    'Markdown-Notizen, Projekte, gespeicherte Ansichten, Formulare und Datenbanken anpassen.',
  activityFeedLabel: 'Aktivitätsfeed',
  activityFeedDescription:
    'Ihre letzten Aktivitäten und andere Aktivitäten anzeigen, auf die Sie Zugriff haben.',
  tagTeamSharingLabel: 'Tags im Team teilen',
  tagTeamSharingDescription:
    'Ein persönliches Tag zu den Team-Tags verschieben oder mit einem vorhandenen Team-Tag zusammenführen.',
  crmMergeLabel: 'CRM-Einträge zusammenführen',
  crmMergeDescription:
    'Team-Admins und -Inhabern mit CRM-Zugriff erlauben, doppelte Unternehmens- oder Kontakteinträge zusammenzuführen.',
  modelsDescription:
    'Legen Sie fest, welche Modelle Beschäftigte mit dem KI-Agenten verwenden können und welches Modell für neue Chats voreingestellt ist.',
  modelsLoading: 'KI-Modelle werden geladen …',
  modelsLoadFailed:
    'Die KI-Modelle des Arbeitsbereichs konnten nicht geladen werden',
  modelsLoadFailedDescription: 'Die aktuelle Auswahl bleibt gültig.',
  modelsNoPolicy: 'Beschäftigte können den KI-Agenten noch nicht verwenden',
  modelsNoPolicyDescription:
    'Wählen Sie mindestens ein Modell aus und speichern Sie ein Standardmodell, um den KI-Agenten freizuschalten.',
  modelTokenContext: 'Kontext: {{size}} Tokens',
  modelImageContext: 'Kann Bilder verarbeiten · Kontext: {{size}} Tokens',
  modelAllowed: 'Für Beschäftigte freigeben',
  modelAllowedLabel: '{{model}} für Beschäftigte freigeben',
  modelDefault: 'Standardmodell',
  modelDefaultLabel: 'Neue Chats starten mit',
  modelDefaultDescription:
    'Beschäftigte können zu jedem anderen freigegebenen Modell wechseln.',
  modelDefaultPlaceholder: 'Aktivieren Sie zuerst ein Modell',
  modelEffortDefault: 'Standard-Denkaufwand',
  modelEffortDefaultDescription:
    'Der Macro-Agent, Chats und eigene Agenten nutzen den ersten Aufwand, Routinen den zweiten. Die Aufwandseinstellung im Chat hat Vorrang vor beiden.',
  modelEffortDefaultLabel:
    'Denkaufwand für Macro-Agent und Chats mit {{model}}',
  modelEffortRoutineLabel: 'Denkaufwand für Routinen mit {{model}}',
  modelEffortChatsColumn: 'Macro-Agent & Chats',
  modelEffortRoutinesColumn: 'Routinen',
  modelEffortSameAsChats: 'Wie Macro-Agent',
  modelEffortProvider: 'Anbieter-Standard',
  modelEffortNone: 'Aus',
  modelEffortMinimal: 'Minimal',
  modelEffortLow: 'Niedrig',
  modelEffortMedium: 'Mittel',
  modelEffortHigh: 'Hoch',
  modelEffortXHigh: 'Sehr hoch',
  modelEffortMax: 'Maximal',
  modelsSave: 'Speichern',
  modelsSaving: 'Wird gespeichert …',
  modelsSaved:
    'Gespeichert. Die Änderung gilt innerhalb einer Minute für alle Beschäftigten.',
  modelsSaveNeedsModel:
    'Aktivieren Sie mindestens ein Modell, bevor Sie speichern.',
  modelsSaveForbidden:
    'Nur Team-Inhaber und Admins können diese Einstellung ändern.',
  modelsSaveFailed:
    'Die KI-Modelle konnten nicht gespeichert werden. Versuchen Sie es erneut.',
  modelsSaveMissingAllowed: 'Geben Sie mindestens ein Modell frei.',
  modelsSaveUnknownModel: 'Unbekanntes KI-Modell',
  modelsSaveDuplicateModel: 'Ein KI-Modell wurde mehrfach ausgewählt.',
  modelsSaveInvalidDefault: 'Das Standardmodell muss freigegeben sein.',
  modelsSaveEffortModel:
    'Ein Standard-Denkaufwand ist nur für freigegebene Modelle möglich.',
  modelsSaveInvalidEffort:
    'Dieses Modell unterstützt den gewählten Denkaufwand nicht.',
  modelsSaveSettingsUnavailable:
    'Die Einstellungen des Arbeitsbereichs sind nicht verfügbar.',
  modelsSaveSessionUnavailable: 'Die Sitzung ist nicht verfügbar.',
  modelsSaveNoSession: 'Sie sind nicht im Arbeitsbereich angemeldet.',
  mistralLargeDescription:
    'Das größte Modell von Mistral. Es analysiert die Anfrage vor der Antwort und eignet sich am besten für komplexe Aufgaben mit mehreren Schritten.',
  deepSeekFlashDescription:
    'Schnell und kostengünstig. Es antwortet ohne vorherigen Analyseschritt und eignet sich für alltägliche Fragen.',
  glmFlashDescription:
    'Ein schnelles Modell, das die Anfrage vor der Antwort kurz analysiert.',
  calendarStatusSyncing: 'Kalender wird synchronisiert…',
  calendarStatusReady: 'Kalender synchronisiert',
  calendarStatusReadyAt: 'Kalender synchronisiert am {{time}}',
  calendarStatusError: 'Kalendersynchronisierung fehlgeschlagen',
  calendarStatusErrorSince:
    'Kalendersynchronisierung fehlgeschlagen. Zuletzt synchronisiert am {{time}}',
  calendarStatusRejected:
    'Der Anbieter hat das Kalenderpasswort abgelehnt. Speichern Sie ein neues App-Passwort.',
  calendarStatusDisabled: 'Kalendersynchronisierung ist aus',
};
