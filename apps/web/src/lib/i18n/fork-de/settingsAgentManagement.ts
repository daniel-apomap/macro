export default {
  pageDescription:
    'Eigene Assistenten mit eigenem Namen, Anweisungen, Modell und Ausführungsort.',
  yourAgents: 'Ihre Agenten',
  sharingDescription: 'Mit Ihrem Team geteilt oder nur für Sie.',
  addAgent: 'Agent hinzufügen',
  loading: 'Agenten werden geladen…',
  loadFailed:
    'Ihre Agenten konnten nicht geladen werden. Laden Sie die Seite erneut.',
  created: 'Agent erstellt',
  createFailed: 'Agent konnte nicht erstellt werden',
  updated: 'Agent aktualisiert',
  updateFailed: 'Agent konnte nicht aktualisiert werden',
  deleted: 'Agent gelöscht',
  deleteFailed: 'Agent konnte nicht gelöscht werden',
  message: 'Nachricht',
  messageNamed: 'Nachricht an {{name}} senden',
  machinesDescription:
    'Anbieter und Rechner, auf denen Ihre Agenten laufen können.',
  newMachine: 'Neuer Rechner',
  builtInMachines: 'Integrierte Rechner',
  builtIn: 'Integriert',
  macroMachineDescription:
    'Der integrierte Agent von Macro nutzt die offiziellen Macro-Werkzeuge und MCP-Server.',
  codingPreferencesFailed:
    'Coding-Einstellungen konnten nicht aktualisiert werden',
  codingSessions: 'Coding-Sitzungen',
  createTasks: 'Aufgaben erstellen',
  createTasksDescription:
    'Jede Coding-Sitzung mit einer Macro-Aufgabe verknüpfen',
  openPullRequests: 'Pull Requests öffnen',
  openPullRequestsDescription: 'Codeänderungen als Pull Request bereitstellen',
  machineRemoved: 'Rechner entfernt',
  machineRemoveFailed: 'Rechner konnte nicht entfernt werden',
  machineRenameFailed: 'Rechner konnte nicht umbenannt werden',
  renameMachine: 'Rechner umbenennen',
  invalidPairing:
    'Dieser Kopplungscode ist ungültig, abgelaufen oder bereits verwendet.',
  machineConnected: 'Rechner verbunden',
  pairingDescription:
    'Verbinden Sie einen Agenten, der auf Ihrem eigenen Rechner läuft.',
  pairingSuccess:
    'Rechner verbunden. macrod schließt die Kopplung automatisch ab.',
  tryAnotherCode: 'Anderen Code versuchen',
  pairingConfirmCode:
    'Prüfen Sie, ob der Code mit dem von macrod angezeigten Code übereinstimmt.',
  requestedName: 'Angeforderter Name:',
  host: 'Host:',
  pairingExpires: {
    one: 'Läuft in {{count}} Minute ab',
    other: 'Läuft in {{count}} Minuten ab',
  },
  onlyYouCanRun: 'Nur Sie können Agenten auf diesem Rechner ausführen.',
  teamCanRun: 'Ihr Team kann Agenten auf diesem Rechner ausführen.',
  joinTeamToShareMachine:
    'Erstellen Sie ein Team oder treten Sie einem bei, um Rechner zu teilen.',
  bypassPermissions: 'Überspringen von Berechtigungsabfragen erlauben',
  bypassPermissionsDescription:
    'Wenn dies ausgeschaltet ist, muss jeder Agent auf diesem Rechner um Erlaubnis bitten. Sie können das später unter „Rechner“ ändern.',
  bypassPermissionsWarning:
    'Agenten können ohne Zustimmung Befehle ausführen und Dateien auf diesem Rechner bearbeiten. Aktivieren Sie dies nur, wenn Sie allen vertrauen, die dort Agenten erstellen können.',
  pairingLookingUp: 'Kopplungscode wird geprüft…',
  pairingCode: 'Kopplungscode',
  pairingNewCode:
    'Bereits eingerichtet? Drücken Sie in macrod {{key}}, um einen neuen Code zu erhalten.',
  approving: 'Wird genehmigt…',
  lookUp: 'Prüfen',
  removeMachineNamed: '„{{name}}“ entfernen?',
  removeMachineDescription:
    'Agenten auf diesem Rechner werden erst nach dem erneuten Verbinden wieder ausgeführt. macrod muss dafür erneut gekoppelt werden.',
  removingMachine: 'Wird entfernt…',
  removeMachine: 'Rechner entfernen',
  lastConnected: 'Zuletzt verbunden: {{date}}',
  neverConnected: 'Noch nie verbunden',
  machinesUnavailable:
    'Ihre Rechner konnten nicht geladen werden. Laden Sie die Seite erneut.',
  editAgent: 'Agent bearbeiten',
  newAgent: 'Neuer Agent',
  editorDescription:
    'Geben Sie dem Agenten einen Namen und Anweisungen. Wählen Sie, wo er ausgeführt wird.',
  profile: 'Profil',
  profileDescription: 'So erscheint der Agent in Kanälen und Erwähnungen.',
  uploadAvatar: 'Profilbild hochladen',
  avatar: 'Profilbild',
  avatarHint: 'Optional · quadratische Bilder eignen sich am besten',
  upload: 'Hochladen',
  uploading: 'Wird hochgeladen…',
  uploadFailed: 'Profilbild konnte nicht hochgeladen werden',
  name: 'Name',
  nameExample: 'Fehlerbehebung',
  instructions: 'Anweisungen',
  instructionsDescription:
    'Diese Anweisungen erhält der Agent zu Beginn jeder Unterhaltung.',
  instructionsExample:
    'Beschreiben Sie die Rolle Ihres Agenten, wie er arbeiten soll und wie ein gutes Ergebnis aussieht…',
  whereItRuns: 'Ausführungsort',
  whereItRunsDescription: 'Wählen Sie, wo der Agent seine Aufgaben ausführt.',
  inMacro: 'In Macro',
  inMacroDescription:
    'Schnell und integriert. Nutzt Macro-Tools und Ihre verbundenen Apps.',
  inCursor: 'In Cursor',
  cursorDescription: 'Läuft als Cursor Cloud Agent mit Ihrem Cursor-Tarif.',
  cursorConnectDescription:
    'Verbinden Sie zuerst Cursor. Der Agent läuft dann als Cursor Cloud Agent mit Ihrem Cursor-Tarif.',
  connectCursor: 'Cursor verbinden',
  connect: 'Verbinden',
  ownMachine: 'Auf Ihrem Computer',
  ownMachineNamed: 'Auf Ihrem Computer · {{name}}',
  localRuntimeDescription:
    'Ihr Agent auf Ihrem eigenen Computer. Verwenden Sie macrod mit lokalem Claude Code, Codex oder einer anderen Laufzeit.',
  setUpMachine: 'Eigenen Computer einrichten',
  setUp: 'Einrichten',
  machine: 'Computer',
  machineOffline: 'Nicht verbundener Computer',
  teamMachine: 'Teamcomputer',
  offline: 'Offline',
  model: 'Modell',
  defaultModel: 'Standardmodell',
  loadingModels: 'Modelle werden geladen…',
  noModelDiscovery: 'Modellliste nicht verfügbar',
  noModelSupport: 'Dieser Computer unterstützt keine Modellauswahl.',
  noModels: 'Dieser Computer hat keine Modelle zurückgegeben.',
  thisMachine: 'dieser Computer',
  modelsFailed: 'Modelle konnten nicht geladen werden: {{name}}.',
  retryModels: 'Modelle erneut laden: {{name}}',
  whoCanUse: 'Wer kann ihn nutzen?',
  whoCanUseDescription:
    'Private Agenten gehören Ihnen. Team-Agenten arbeiten in gemeinsamen Kanälen.',
  share: 'Freigabe',
  private: 'Privat',
  team: 'Team',
  onlyYouUse: 'Nur Sie können diesen Agenten verwenden und verwalten.',
  onlyCreator:
    'Nur die Person, die diesen Agenten erstellt hat, kann ihn privat machen.',
  teamCanUse: 'Ihr Team kann diesen Agenten in gemeinsamen Kanälen verwenden.',
  joinToShare:
    'Erstellen Sie ein Team oder treten Sie einem bei, bevor Sie Agenten freigeben.',
  teamOwnerRequired:
    'Team-Agenten müssen einem Team gehören. Erstellen Sie in den Team-Einstellungen ein Team oder treten Sie einem bei.',
  advanced: 'Erweitert',
  hide: 'Ausblenden',
  show: 'Anzeigen',
  mentions: 'Auf Erwähnungen antworten',
  coding: 'Coding-Agent',
  codingDescription:
    'Postet einen Verweis auf die laufende Sitzung. Öffnen Sie ihn, um dem Agenten bei der Arbeit in einem Repository zuzusehen.',
  chat: 'Chat-Agent',
  chatDescription:
    'Antwortet wie ein Teammitglied direkt im Thread, so wie @macro.',
  permissionRequests: 'Berechtigungsanfragen',
  alwaysPrompt: 'Immer nachfragen',
  alwaysPromptDescription:
    'Wer die Sitzung bearbeiten darf, genehmigt oder verweigert jede Berechtigungsanfrage.',
  bypassUnavailable:
    'Dieser Computer verlangt eine Bestätigung. Aktivieren Sie in den Computereinstellungen unter „Optionen“ die Einstellung „Vor Aktionen nicht fragen“.',
  alwaysBypass: 'Immer überspringen',
  alwaysBypassDescription: 'Tool-Aufrufe ohne Rückfrage genehmigen.',
  connections: 'Verbindungen',
  connectionsDescription:
    'Legt fest, welche verbundenen Apps (MCP-Tools) dieser Agent verwenden kann.',
  connectedApps: 'Ihre verbundenen Apps',
  useConnectedApps: 'Meine verbundenen Apps verwenden',
  useConnectedAppsDescription:
    'Der Agent verwendet die Apps, die jeweils die Person verbunden hat, die ihn ausführt.',
  specificApps: 'Bestimmte Apps',
  specificAppsDescription:
    'Wählen Sie Apps aus dem Katalog. Jede Person verbindet ihr eigenes Konto.',
  teamConnections:
    'Verbindungen sind persönlich. Teammitglieder, die diesen Agenten verwenden, verbinden diese Apps unter „Agenten“ → „Verbindungen“. Hier sehen Sie nur Ihre eigenen Verbindungen.',
  channels: 'Kanäle',
  channelsDescription:
    'Wählen Sie, ob der Agent in allen oder nur in bestimmten Kanälen verfügbar ist.',
  allChannels: 'Alle Kanäle',
  allChannelsDescription:
    'Der Agent kann wie @macro in allen Kanälen erwähnt werden.',
  specificChannels: 'Bestimmte Kanäle',
  specificChannelsDescription:
    'Nur Mitglieder der ausgewählten Kanäle können den Agenten verwenden.',
  editNamed: '„{{name}}“ bearbeiten',
  deleteNamed: '„{{name}}“ löschen',
  deleteNamedQuestion: '„{{name}}“ löschen?',
  deleteAgent: 'Agent löschen',
  deletingAgent: 'Wird gelöscht…',
  deleteAgentDescription:
    'Der Agent wird aus allen Kanälen entfernt und seine Konfiguration endgültig gelöscht. Das lässt sich nicht rückgängig machen.',
  saveChanges: 'Änderungen speichern',
  saving: 'Wird gespeichert…',
  createAgent: 'Agent erstellen',
  creating: 'Wird erstellt…',
  agentSetup: 'Agent einrichten',
  cursorSetupDescription:
    'Führen Sie Agenten in Macro mit Ihrem Cursor-Abonnement aus.',
  cursorPlan: 'Nutzt Ihren Cursor-Tarif.',
  connected: 'Verbunden',
  manage: 'Verwalten',
  manageCursor: 'Cursor verwalten',
  bringYourAgent: 'Eigenen Agenten verbinden',
  pairDescription:
    'Koppeln Sie Claude Code, Codex oder einen anderen lokalen Agenten mit macrod.',
  setUpAgent: 'Eigenen Agenten einrichten',
  paired: 'Gekoppelt',
  managePaired: 'Gekoppelte Computer verwalten',
  machineSetup: 'Schritte zur Einrichtung des Computers',
  installMacrod: 'macrod installieren',
  terminalCommand:
    'Führen Sie unter macOS oder Linux in einem Terminal Folgendes aus:',
  powerShellCommand: 'Führen Sie unter Windows in PowerShell Folgendes aus:',
  updateMacrod:
    'Führen Sie den Befehl später erneut aus, um macrod zu aktualisieren.',
  runMacrod: 'macrod starten',
  startCommand:
    'Öffnen Sie ein Terminal in dem Ordner, in dem macrod seine Konfiguration speichern soll. Führen Sie Folgendes aus:',
  runQuickstart:
    'Wählen Sie in Quickstart den Agenten, den Arbeitsbereich und die Zugriffsrechte aus und wählen Sie dann {{action}}. Lassen Sie macrod weiterlaufen.',
  enterPairingCode: 'Kopplungscode eingeben',
  terminalPairingCode:
    'Geben Sie den Gerätecode aus dem Terminal ein, um diesen Computer zu prüfen und zu verbinden.',
  selectedChannels: { one: '{{count}} Kanal', other: '{{count}} Kanäle' },
  selectedApps: {
    one: '{{count}} ausgewählte App',
    other: '{{count}} ausgewählte Apps',
  },
  apiKeyPlanUpgrade:
    'API-Schlüssel für Agenten sind in Premium und Max enthalten. Bis zum Tarifwechsel nutzt dieser Agent Ihr Macro-Kontingent.',
  apiKeyPlan: 'API-Schlüssel für Agenten sind in Premium und Max enthalten.',
  unusedModelKey:
    'Das Modell nutzt den gespeicherten Schlüssel für {{provider}} nicht.',
  unusedKey:
    'Dieser Agent hat einen gespeicherten API-Schlüssel für {{provider}}, den er hier nicht nutzt.',
  apiKeyBilling:
    'Die Nutzung dieses Agenten wird über Ihr {{provider}}-Konto statt über Macro abgerechnet. Lassen Sie das Feld leer, um Ihr Macro-Kontingent zu verwenden.',
  apiKey: 'API-Schlüssel für {{provider}}',
  keyOptional: 'Optional',
  keyDefault: 'Ohne Schlüssel nutzt der Agent Ihr Macro-Kontingent.',
  addKey: 'Schlüssel hinzufügen',
  removeKey: 'Schlüssel entfernen',
  remove: 'Entfernen',
  cancelKey: 'API-Schlüssel nicht hinzufügen',
  keySaveFailed:
    'Der Agent wurde gespeichert, sein API-Schlüssel jedoch nicht: {{reason}}',
  keySaveUnknown: 'Unbekannter Fehler',
  repository: 'Standard-Repository',
  repositoryHelp:
    'Wählen Sie ein GitHub-Repository für neue Coding-Unterhaltungen auf diesem Gerät. Die automatische Auswahl verwendet Ihre Anweisung und Ihre letzten Aktivitäten.',
  repositoryAuto: 'Automatisch auswählen',
  repositoriesLoading: 'Repositorys werden geladen…',
  repositoriesFailed: 'GitHub-Repositorys konnten nicht geladen werden.',
  repositoryUnavailable: '{{repository}} (nicht verfügbar)',
  repositoryUnavailableHelp:
    'Auf dieses Repository kann nicht mehr zugegriffen werden. Neue Unterhaltungen wählen das Repository automatisch aus, bis Sie ein anderes auswählen oder den Zugriff wiederherstellen.',
};
