import type { PartialDictionary } from '../dictionary';

export default {
  document: 'Dokument wird geladen',
  title: 'Titel wird geladen',
  properties: 'Eigenschaften werden geladen',
  pdf: 'PDF wird geladen',
  code: 'Code wird geladen',
  image: 'Bild wird geladen',
  video: 'Video wird geladen',
  file: 'Datei wird geladen',
  media: 'Medien werden geladen',
  history: 'Verlauf wird geladen',
  similarTasks: 'Ähnliche Aufgaben werden geladen',
  pullRequests: 'Pull Requests werden geladen',
  timeLogged: 'Erfasste Zeit wird geladen',
  preview: 'Vorschau wird geladen',
  snapshot: 'Momentaufnahme wird geladen',
  database: 'Datenbank wird geladen',
  agentSession: 'Agentensitzung wird geladen',
  message: 'Nachricht wird geladen',
  results: 'Ergebnisse werden geladen',
  comments: 'Kommentare werden geladen',
} satisfies NonNullable<PartialDictionary['documentLoading']>;
