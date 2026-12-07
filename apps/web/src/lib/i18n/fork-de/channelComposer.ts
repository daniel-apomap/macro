import type { PartialDictionary } from '../dictionary';

export default {
  draftTitle: 'Nachrichtenentwurf',
  draftBadge: 'Entwurf',
  directMessageWith: 'Direktnachricht an {{name}}',
  groupWithTwo: 'Gruppenchat mit {{first}} und {{second}}',
  groupWithOthers:
    'Gruppenchat mit {{first}}, {{second}} und weiteren Personen',
  unknownRecipient: 'Unbekannt',
  recipients: 'An: Macro-Nutzer, Kanäle oder E-Mail-Adressen',
  recipientsWithAgents: 'An: Personen, Agenten, Kanäle oder E-Mail-Adressen',
  draftHint:
    'Teilen Sie Dateien, Aufgaben und E-Mails oder erwähnen Sie jemanden mit @. Wer Macro noch nicht nutzt, wird per E-Mail über Ihre Nachricht informiert.',
  sendMessage: 'Nachricht senden',
  sendMessageTo: 'Nachricht an {{name}} senden',
  selectRecipient: 'Wählen Sie mindestens einen Empfänger aus.',
  sendFailed:
    'Die Nachricht konnte nicht gesendet werden. Ihr Entwurf bleibt erhalten.',
  addToMessage: 'Zur Nachricht hinzufügen',
  mention: 'Erwähnen',
  formatText: 'Text formatieren',
  attachFiles: 'Dateien anhängen',
  gif: 'GIF',
  create: 'Erstellen',
  newTask: 'Neue Aufgabe',
  newPoll: 'Neue Umfrage',
  newForm: 'Neues Formular',
  newDocument: 'Neues Dokument',
  askMacro: 'Macro fragen',
  joinCall: 'An Anruf teilnehmen',
  startCall: 'Anruf starten',
  microphone: 'Diktieren oder aufnehmen',
  dictate: 'Diktieren',
  voiceMemo: 'Sprachnotiz',
  voiceMemoFileName: 'Sprachnotiz {{time}}',
  recordVoiceMemo: 'Sprachnotiz aufnehmen',
  voiceMemoRecording: 'Sprachnotiz wird aufgenommen',
  voiceMemoStarting: 'Wird gestartet …',
  voiceMemoAttaching: 'Wird angehängt …',
  cancelVoiceMemo: 'Sprachnotiz verwerfen',
  stopVoiceMemo: 'Aufnahme beenden und anhängen',
  retryVoiceMemo: 'Erneut versuchen, die Sprachnotiz anzuhängen',
  playVoiceMemo: 'Sprachnotiz abspielen',
  pauseVoiceMemo: 'Sprachnotiz pausieren',
  seekVoiceMemo: 'Position in der Sprachnotiz',
  voiceMemoPosition: '{{position}} von {{length}}',
  removeVoiceMemo: 'Sprachnotiz entfernen',
  voiceMemoUploading: 'Sprachnotiz wird hochgeladen',
  voiceMemoMicrophoneDenied:
    'Der Mikrofonzugriff ist blockiert. Erlauben Sie ihn in den Browsereinstellungen und versuchen Sie es erneut.',
  voiceMemoMicrophoneMissing: 'Es wurde kein Mikrofon gefunden.',
  voiceMemoMicrophoneFailed:
    'Das Mikrofon konnte nicht gestartet werden. Versuchen Sie es erneut.',
  voiceMemoRecordingFailed:
    'Die Aufnahme wurde unerwartet beendet. Versuchen Sie es erneut.',
  voiceMemoEmpty: 'Es wurde nichts aufgenommen. Versuchen Sie es erneut.',
  voiceMemoLimit:
    'Sprachnotizen enden nach 5 Minuten. Diese Aufnahme wurde angehängt.',
  voiceMemoUploadFailed: 'Die Sprachnotiz konnte nicht angehängt werden.',
  voiceMemoInterrupted:
    'Die Aufnahme läuft jetzt in einem anderen Eingabefeld.',
} satisfies NonNullable<PartialDictionary['channelComposer']>;
