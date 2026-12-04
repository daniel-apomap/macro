import type { PartialDictionary } from '../dictionary';

export default {
  start: 'Diktat starten',
  unavailable: 'Diktieren ist in diesem Browser nicht verfügbar',
  panel: 'Diktat',
  cancel: 'Diktat abbrechen',
  confirm: 'Diktat übernehmen',
  retry: 'Erneut transkribieren',
  starting: 'Wird gestartet…',
  transcribing: 'Wird transkribiert…',
  limitReached: 'Limit erreicht',
  noSpeech: 'Es wurde keine Sprache erkannt. Versuchen Sie es erneut.',
  noAudio: 'Es wurde kein Ton aufgenommen. Versuchen Sie es erneut.',
  limitNotice: 'Aufnahmelimit erreicht.',
  transcriptionFailed:
    'Die Transkription ist fehlgeschlagen. Versuchen Sie es erneut.',
  moved: 'Das Diktat wurde in ein anderes Eingabefeld verschoben.',
  microphoneFailed:
    'Der Zugriff auf Ihr Mikrofon ist fehlgeschlagen. Prüfen Sie die Berechtigungen und versuchen Sie es erneut.',
} satisfies NonNullable<PartialDictionary['dictation']>;
