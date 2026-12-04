import type { PartialDictionary } from '../dictionary';

export default {
  inviteTitle: 'Agenten einladen',
  nameIt: 'Name des Agenten',
  defaultName: 'Macronaught',
  tooLong: {
    one: 'Verwenden Sie höchstens {{count}} Zeichen',
    other: 'Verwenden Sie höchstens {{count}} Zeichen',
  },
  voice: 'Stimme',
  chooseVoice: 'Stimme auswählen',
  loadingVoices: 'Stimmen werden geladen …',
  showVoices: 'Stimmen anzeigen',
  voicesFailed: 'Die Stimmen konnten nicht geladen werden.',
  playSample: 'Stimmprobe abspielen',
  stopSample: 'Stimmprobe stoppen',
  sampleFailed:
    'Die Stimmprobe konnte nicht abgespielt werden. Versuchen Sie es erneut.',
  changeVoice: 'Stimme ändern',
  cloneBrain: 'Gehirn klonen',
  cloneBrainCopying: 'Wird kopiert …',
  cloneBrainCopied: 'Kopiert · Läuft in {{minutes}} Min. ab',
  cloneBrainFailed: 'Kopieren fehlgeschlagen. Versuchen Sie es erneut',
  voiceTitle: 'Stimme für {{name}}',
  voiceNextCall: 'Die neue Stimme wird ab dem nächsten Anruf verwendet.',
  voiceLoadFailed: 'Die aktuelle Stimme konnte nicht geladen werden.',
  saveVoice: 'Stimme speichern',
  savingVoice: 'Wird gespeichert …',
  voiceSaved: '{{name}} verwendet beim nächsten Anruf die neue Stimme',
  voiceInvalid: 'Diese Stimme ist nicht verfügbar. Wählen Sie eine andere aus.',
  voiceSaveFailed:
    'Die Stimme konnte nicht gespeichert werden. Ihre Auswahl bleibt erhalten. Versuchen Sie es erneut.',
  giveItAComputer: 'Computer für den Agenten',
  chargeAdded:
    'Ein eigener Computer, der rund um die Uhr läuft. Zu Ihrem Team-Abo kommen für den Rest des Abrechnungszeitraums anteilig {{price}} hinzu. Der Platz für den Agenten kostet nichts extra.',
  chargeIncluded:
    'Ein eigener Computer, der rund um die Uhr läuft. Weder der Computer noch der Platz für den Agenten kosten in Ihrem Team-Abo extra.',
  sizesFailed: 'Die verfügbaren Computergrößen konnten nicht geladen werden.',
  tryAgain: 'Erneut versuchen',
  nameRequired: 'Geben Sie Ihrem Agenten einen Namen, um fortzufahren.',
  add: 'Agenten hinzufügen',
  addPriced: 'Agenten hinzufügen · {{price}}',
  declined:
    'Ihre Karte wurde abgelehnt. Es wurde nichts berechnet oder eingerichtet. Aktualisieren Sie Ihre Karte oder versuchen Sie es erneut, wenn Ihre Bank die Zahlung freigegeben hat.',
  updateCard: 'Karte aktualisieren',
  noSizeForSale:
    'Alle Computergrößen sind derzeit ausverkauft. Versuchen Sie es später erneut.',
  noRoom:
    'Derzeit ist keine Kapazität für einen Computer der Größe {{size}} frei. Es wurde nichts berechnet. Wählen Sie eine andere Größe.',
  notStarted:
    '{{name}} konnte auf dem zugewiesenen Computer nicht starten. Wählen Sie „Agenten hinzufügen“, um den Agenten ohne Mehrkosten auf demselben Computer zu starten.',
  refunded:
    '{{name}} konnte auch beim erneuten Versuch nicht starten. Die Abbuchung wurde rückgängig gemacht und der Computer freigegeben. Wählen Sie „Agenten hinzufügen“, um mit einem neuen Computer zu starten. Ihnen wird nichts doppelt berechnet.',
  inviteInProgress: 'Der Agent wird noch hinzugefügt. Warten Sie einen Moment.',
  invalid:
    'Prüfen Sie den Namen, die Aufgabenbeschreibung und die Persönlichkeit.',
  notEnabled: 'Agenten sind für dieses Team noch nicht verfügbar.',
  computerUnavailable:
    'Für diesen Agenten konnte kein Computer gekauft werden.',
  repositoryFailed:
    'Der Arbeitsbereich des Agenten konnte nicht eingerichtet werden. Es wurde nichts berechnet. Versuchen Sie es erneut.',
  failed: 'Der Agent konnte nicht eingeladen werden. Versuchen Sie es erneut.',
  statusProvisioning: 'Wird eingerichtet',
  statusStarting: 'Wird gestartet',
  statusRunning: 'Läuft',
  statusPaused: 'Pausiert',
  statusUnhealthy: 'Antwortet nicht',
  statusFailed: 'Handlungsbedarf',
  statusReleased: 'Freigegeben',
  statusSetupFailed: 'Einrichtung fehlgeschlagen',
  statusOffline: 'Offline',
  statusNotRunning: 'Läuft nicht',
  retrySetup: 'Erneut versuchen',
  retryFailed:
    'Die Einrichtung von {{name}} konnte nicht erneut gestartet werden. Versuchen Sie es erneut.',
  readyNotice: '{{name}} ist bereit',
  readyNoticeBody: 'Senden Sie {{name}} eine Nachricht, um loszulegen.',
  failedNotice: '{{name}} konnte nicht eingerichtet werden',
  failedNoticeBody:
    'Versuchen Sie es in der Mitgliederliste in der Zeile von {{name}} erneut.',
  messageAgent: 'Nachricht an {{name}}',
  openDirectMessageFailed:
    'Die Unterhaltung konnte nicht geöffnet werden. Versuchen Sie es erneut.',
  connectClaude: 'Claude-Abo verbinden',
  reconnectClaude: 'Claude-Abo erneut verbinden',
  dmSettingUp:
    '{{name}} wird noch eingerichtet und antwortet, sobald die Einrichtung abgeschlossen ist.',
  dmSetupFailed:
    '{{name}} läuft nicht, weil die Einrichtung fehlgeschlagen ist.',
  dmOffline: '{{name}} läuft nicht, weil der Computer offline ist.',
  dmNotRunning: '{{name}} läuft derzeit nicht.',
  remove: 'Agenten entfernen',
  removeTitle: '„{{name}}“ entfernen?',
  removeBody:
    'Der Computer und die Dateien des Agenten werden gelöscht. Das lässt sich nicht rückgängig machen.',
  removeConfirm: 'Entfernen',
  removeFailed:
    '{{name}} konnte nicht entfernt werden. Versuchen Sie es erneut.',
  connectClaudeTitle: '{{name}} mit Ihrem Claude-Abo verbinden',
  connectClaudeBody:
    '{{name}} nutzt ab der nächsten Aufgabe Ihr Claude-Pro- oder Max-Abo statt Macro-Guthaben.',
  connectClaudeFootnote:
    'Die Anmeldung bleibt nur auf dem Computer von {{name}} gespeichert. Sie können sie jederzeit in den Einstellungen auf claude.ai widerrufen.',
  claudeSignedIn: '{{name}} nutzt jetzt Ihr Claude-Abo',
  claudeCredits: 'Claude: Macro-Guthaben',
  claudeSignedInState: 'Claude: Ihr Abo',
  claudeExpired: 'Claude-Anmeldung abgelaufen',
  useCreditsTitle: '{{name}} auf Macro-Guthaben umstellen?',
  useCreditsBody:
    '{{name}} wird bei Claude abgemeldet und nutzt das Macro-Guthaben Ihres Teams.',
  useCreditsFailed:
    '{{name}} konnte nicht auf Macro-Guthaben umgestellt werden. Versuchen Sie es erneut.',
} satisfies NonNullable<PartialDictionary['teamAgents']>;
