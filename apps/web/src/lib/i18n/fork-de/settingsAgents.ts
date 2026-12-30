import type { PartialDictionary } from '../dictionary';

export default {
  title: 'Agenten',
  description:
    'Eigene Assistenten mit eigenem Namen, eigenen Anweisungen, eigenem Modell und eigenem Ausführungsort.',
  yourAgents: 'Ihre Agenten',
  yourAgentsDescription: 'Mit Ihrem Team geteilt oder nur für Sie.',
  addAgent: 'Agent hinzufügen',
  loadingAgents: 'Agenten werden geladen…',
  loadAgentsFailed:
    'Ihre Agenten konnten nicht geladen werden. Laden Sie die Seite neu.',
  createFailed: 'Agent konnte nicht erstellt werden',
  updateFailed: 'Agent konnte nicht aktualisiert werden',
  deleted: 'Agent gelöscht',
  deleteFailed: 'Agent konnte nicht gelöscht werden',
  sharePrivate: 'Privat',
  shareTeam: 'Team',
  inMacro: 'In Macro',
  inCursor: 'In Cursor',
  onYourMachineNamed: 'Auf Ihrem Computer · {{machine}}',
  disconnectedMachine: 'Getrennter Computer',
  teamMachine: 'Teamcomputer',
  offline: 'Offline',
  allChannels: 'Alle Kanäle',
  effortSummary: 'Denkaufwand: {{effort}}',
  selectedChannels: {
    one: '{{count}} ausgewählter Kanal',
    other: '{{count}} ausgewählte Kanäle',
  },
  message: 'Nachricht',
  messageAgent: '{{name}} eine Nachricht senden',
  editAgentNamed: '{{name}} bearbeiten',
  deleteAgentNamed: '{{name}} löschen',
  avatarOf: 'Avatar von {{name}}',
  deleteTitle: '{{name}} löschen?',
  deleteDescription:
    'Der Agent wird aus allen Kanälen entfernt und seine Konfiguration endgültig gelöscht. Dies kann nicht rückgängig gemacht werden.',
  deleting: 'Wird gelöscht…',
  deleteAgent: 'Agent löschen',
  modelUnavailable: '{{model}} (nicht verfügbar)',
  savedModelUnavailable: '{{model}} (gespeichert, nicht verfügbar)',
  codingAgent: 'Coding-Agent',
  chatAgent: 'Chat-Agent',
  channelCount: {
    one: '{{count}} Kanal',
    other: '{{count}} Kanäle',
  },
  yourConnectedApps: 'Ihre verbundenen Apps',
  selectedApps: {
    one: '{{count}} ausgewählte App',
    other: '{{count}} ausgewählte Apps',
  },
  model: 'Modell',
  modelDiscoveryUnavailable: 'Modellerkennung nicht verfügbar',
  loadingModels: 'Modelle werden geladen…',
  defaultModel: 'Standardmodell',
  loadModelsFailed: 'Die Modelle für {{machine}} konnten nicht geladen werden.',
  loadModelsFailedThisMachine:
    'Die Modelle für diesen Computer konnten nicht geladen werden.',
  retryModels: 'Modelle für {{machine}} erneut laden',
  retryModelsThisMachine: 'Modelle für diesen Computer erneut laden',
  modelSelectionUnsupported: 'Dieser Computer unterstützt keine Modellauswahl.',
  noModels: 'Dieser Computer hat keine Modelle zurückgegeben.',
  apiKeyPlanLockedSaved:
    'API-Schlüssel für Agenten sind in den Tarifen Premium und Max enthalten. Bis zu einem Upgrade nutzt dieser Agent das Macro-Kontingent.',
  apiKeyPlanLocked:
    'API-Schlüssel für Agenten sind in den Tarifen Premium und Max enthalten.',
  apiKeyOtherProvider:
    'Der gespeicherte {{provider}}-Schlüssel wird mit diesem Modell nicht verwendet.',
  apiKeyBills:
    'Die Nutzung dieses Agenten wird über Ihr {{provider}}-Konto statt über Macro abgerechnet. Lassen Sie das Feld leer, um Macro zu nutzen.',
  apiKeyLabel: '{{provider}}-API-Schlüssel',
  optional: '· Optional',
  apiKeyOffer: 'Nutzt das Macro-Kontingent, sofern Sie keinen hinzufügen.',
  addKey: 'Schlüssel hinzufügen',
  cancelApiKey: 'API-Schlüssel verwerfen',
  remove: 'Entfernen',
  apiKeyNotSaved:
    'Der Agent wurde gespeichert, sein API-Schlüssel jedoch nicht: {{reason}}',
  apiKeyNotSavedUnknown:
    'Der Agent wurde gespeichert, sein API-Schlüssel jedoch nicht: Es ist ein Fehler aufgetreten',
  uploadAvatarFailed: 'Avatar konnte nicht hochgeladen werden',
  editAgent: 'Agent bearbeiten',
  newAgent: 'Neuer Agent',
  editorDescription:
    'Geben Sie ihm einen Namen, sagen Sie ihm, was er tun soll, und wählen Sie, wo er läuft.',
  profile: 'Profil',
  profileDescription: 'So erscheint der Agent in Kanälen und Erwähnungen.',
  uploadAvatar: 'Profilbild hochladen',
  draftName: 'Agent',
  avatar: 'Profilbild',
  avatarHint: 'Optional · quadratische Bilder eignen sich am besten',
  uploading: 'Wird hochgeladen…',
  upload: 'Hochladen',
  name: 'Name',
  namePlaceholder: 'Fehlerbehebung',
  tag: '@Tag',
  tagPlaceholder: 'fehlerbehebung',
  instructions: 'Anweisungen',
  instructionsDescription:
    'Diese Anweisungen erhält der Agent zu Beginn jeder Unterhaltung.',
  instructionsPlaceholder:
    'Beschreiben Sie die Rolle Ihres Agenten, wie er arbeiten soll und wie ein gutes Ergebnis aussieht…',
  whereItRuns: 'Ausführungsort',
  whereItRunsDescription: 'Wählen Sie, wo der Agent seine Aufgaben ausführt.',
  inMacroDescription:
    'Schnell und integriert. Nutzt Macro-Tools und Ihre verbundenen Apps.',
  inCursorDescription: 'Läuft als Cursor Cloud Agent mit Ihrem Cursor-Tarif.',
  inCursorConnectFirst:
    'Verbinden Sie zuerst Cursor. Der Agent läuft dann als Cursor Cloud Agent mit Ihrem Cursor-Tarif.',
  connectCursor: 'Cursor verbinden',
  connect: 'Verbinden',
  onYourMachine: 'Auf Ihrem Computer',
  onYourMachineDescription:
    'Ihr Agent auf Ihrem eigenen Computer. Verwenden Sie Macrod mit lokalem Claude Code, Codex oder einer anderen Laufzeit.',
  setUpYourMachine: 'Eigenen Computer einrichten',
  setUp: 'Einrichten',
  machine: 'Computer',
  unusedSavedKey:
    'Dieser Agent hat einen gespeicherten API-Schlüssel für {{provider}}, den er hier nicht nutzt.',
  removeKey: 'Schlüssel entfernen',
  whoCanUseIt: 'Wer kann ihn nutzen?',
  whoCanUseItDescription:
    'Private Agenten gehören Ihnen. Team-Agenten arbeiten in gemeinsamen Kanälen.',
  share: 'Freigabe',
  privateDescription: 'Nur Sie können diesen Agenten verwenden und verwalten.',
  privateCreatorOnly:
    'Nur die Person, die diesen Agenten erstellt hat, kann ihn privat machen.',
  teamDescription:
    'Ihr Team kann diesen Agenten in gemeinsamen Kanälen verwenden.',
  teamNeedsTeam:
    'Erstellen Sie ein Team oder treten Sie einem bei, bevor Sie Agenten freigeben.',
  teamNeedsOwner:
    'Team-Agenten müssen einem Team gehören. Erstellen Sie in den Team-Einstellungen ein Team oder treten Sie einem bei, um diese Option zu aktivieren.',
  advanced: 'Erweitert',
  hide: 'Ausblenden',
  show: 'Anzeigen',
  answeringAMention: 'Auf Erwähnungen antworten',
  codingAgentDescription:
    'Postet einen Verweis auf die laufende Sitzung. Öffnen Sie ihn, um dem Agenten bei der Arbeit in einem Repository zuzusehen.',
  chatAgentDescription:
    'Antwortet wie ein Teammitglied direkt im Thread, so wie @macro.',
  permissionRequests: 'Berechtigungsanfragen',
  alwaysPrompt: 'Immer nachfragen',
  alwaysPromptDescription:
    'Wer die Sitzung bearbeiten darf, genehmigt oder verweigert jede Berechtigungsanfrage.',
  machineRequiresPrompts:
    'Dieser Computer verlangt Berechtigungsabfragen. Aktivieren Sie in den Computereinstellungen unter „Optionen“ die Einstellung „Ohne Rückfrage handeln“.',
  alwaysBypass: 'Immer überspringen',
  alwaysBypassDescription: 'Tool-Aufrufe ohne Rückfrage genehmigen.',
  connections: 'Verbindungen',
  connectionsDescription:
    'Legt fest, welche verbundenen Apps (MCP-Tools) dieser Agent verwenden kann.',
  useMyConnectedApps: 'Meine verbundenen Apps verwenden',
  useMyConnectedAppsDescription:
    'Der Agent verwendet die Apps, die jeweils die Person verbunden hat, die ihn ausführt.',
  specificApps: 'Bestimmte Apps',
  specificAppsDescription:
    'Wählen Sie Apps aus dem Katalog. Jede Person verbindet ihr eigenes Konto.',
  connectionsArePersonal:
    'Verbindungen sind persönlich. Teammitglieder, die diesen Agenten verwenden, verbinden diese Apps unter „Agenten“ → „Verbindungen“. Hier sehen Sie nur Ihre eigenen Verbindungen.',
  channels: 'Kanäle',
  channelsDescription:
    'Wählen Sie, ob der Agent in allen oder nur in bestimmten Kanälen verfügbar ist.',
  allChannelsDescription:
    'Der Agent kann wie @macro in allen Kanälen erwähnt werden.',
  specificChannels: 'Bestimmte Kanäle',
  specificChannelsDescription:
    'Nur Mitglieder der ausgewählten Kanäle können den Agenten verwenden.',
  saving: 'Wird gespeichert…',
  creating: 'Wird erstellt…',
  saveChanges: 'Änderungen speichern',
  createAgent: 'Agent erstellen',
  teamNeedsSharedMachine:
    'Geben Sie dieses Gerät für Ihr Team frei, um darauf einen Team-Agenten zu erstellen.',
} satisfies NonNullable<PartialDictionary['settingsAgents']>;
