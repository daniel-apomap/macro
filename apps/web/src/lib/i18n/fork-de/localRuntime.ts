import type { PartialDictionary } from '../dictionary';

export default {
  staleCredential:
    'Der Zugriff dieses Agenten auf Macro ist veraltet. Ihre nächste Nachricht startet ihn mit neuem Zugriff neu, sobald er untätig ist.',
  staleCredentialHint:
    'Seine Macro-Werkzeuge werden bis zum Neustart abgelehnt. Solange er noch beschäftigt ist, erreicht ihn Ihre Nachricht unverändert.',
  title: 'Agenten auf diesem Computer ausführen',
  description:
    'Macro führt die Coding-Agenten, die Sie bereits haben, zum Beispiel Claude Code und Codex, direkt hier mit Ihren eigenen Abonnements und Dateien aus.',
  scanning: 'Agenten auf diesem Computer werden gesucht…',
  found: '{{agent}} auf diesem Computer gefunden.',
  noAgents:
    'Keine unterstützten Agenten gefunden. Installieren Sie Claude Code, Codex, OpenCode oder OpenClaw und suchen Sie erneut.',
  scanAgain: 'Erneut suchen',
  setUp: 'Einrichten',
  setUpWith: '{{agent}} einrichten',
  options: 'Optionen',
  agentLabel: 'Agent',
  workspaceLabel: 'Arbeitsordner',
  workspaceHint:
    'Hier laufen die Sitzungen. Der Ordner wird bei Bedarf erstellt.',
  fullAccess: 'Voller Zugriff',
  suggested: 'Empfohlen',
  fullAccessHint:
    'Agenten dürfen Befehle ausführen und Dateien bearbeiten, ohne jedes Mal zu fragen.',
  connectorHint:
    'Beim ersten Start wird ein kleiner Connector heruntergeladen.',
  stepDetect: 'Agent suchen',
  stepDetectDone: '{{agent}} gefunden',
  stepConnect: 'Diesen Computer verbinden',
  stepConnectStarting: 'Macro wird auf diesem Computer gestartet…',
  stepConnectInstalling: 'Der Connector für {{agent}} wird installiert…',
  stepConnectPairing: 'Dieser Computer wird mit Ihrem Konto verknüpft…',
  stepAgent: 'Agent erstellen',
  stepAgentDone: '@{{handle}} ist bereit',
  otherAccount:
    'Dieser Computer ist mit einem anderen Macro-Konto verbunden. Melden Sie sich mit diesem Konto an, um hier Agenten auszuführen.',
  tryAgain: 'Erneut versuchen',
  readyTitle: '@{{handle}} ist bereit',
  readyDescription:
    'Erwähnen Sie den Agenten in einem Kanal oder starten Sie eine Sitzung. Er läuft auf diesem Computer, solange Macro geöffnet ist.',
  readyWorkspace: 'Sitzungen laufen in {{workspace}}.',
  startSession: 'Sitzung starten',
  done: 'Fertig',
  close: 'Schließen',
  later: 'Nicht jetzt',
  connectedTitle: 'Dieser Computer ist verbunden',
  connectedDescription:
    'Schließen Sie das Fenster, um diesen Agenten hier auszuführen.',
  thisComputer: 'Dieser Computer',
  thisComputerChecking: 'Dieser Computer wird geprüft',
  thisComputerDescription:
    'Die Desktop-App enthält macrod. Sie müssen nichts herunterladen und keinen Kopplungscode eingeben. Beim Einrichten wird Ihr Agent gesucht, macrod gestartet und dieser Computer mit Ihrem Konto verbunden.',
  connectOtherMachine: 'Anderes Gerät verbinden',
  setUpThisComputer: 'Stattdessen diesen Computer einrichten',
  promptTitle: 'Agenten auf diesem Computer ausführen',
  promptBody:
    'Verwenden Sie Claude Code, Codex und andere installierte Agenten mit einem Klick in Macro.',
  agentSetupTitle: 'Mit Ihrem Agenten einrichten',
  agentSetupDescription:
    'Fügen Sie diesen Prompt in Claude Code, Codex, Cursor, Windsurf, OpenCode, Antigravity oder Gemini CLI ein, um macrod zu installieren, dieses Gerät zu koppeln und Ihre Sitzung zu verbinden.',
  copyPrompt: 'Prompt kopieren',
  promptCopied: 'Prompt kopiert',
  copyPromptFailed: 'Der Prompt konnte nicht kopiert werden',
  promptPlatformLabel: 'Zielsystem',
  promptMethodLabel: 'Installationsart',
  promptMethodInstaller: 'Installationsskript',
  promptMethodNix: 'Nix',
  promptMethodNixUnavailable: 'Nix-Module gibt es für macOS und Linux',
  promptInstructionsLabel: 'Eigene Anweisungen (optional)',
  promptInstructionsPlaceholder: 'z. B. Arbeitsordner ~/work',
  promptInstructionsHint:
    'Wird an den Prompt angehängt, zum Beispiel für einen Arbeitsordner, einen bestimmten Agenten oder ein Profil.',
  promptPreviewLabel: 'Vorschau des Prompts',
  expandPrompt: 'Aufklappen',
  collapsePrompt: 'Zuklappen',
  orSetUpManually: 'Oder manuell einrichten',
} satisfies NonNullable<PartialDictionary['localRuntime']>;
