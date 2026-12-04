import type { PartialDictionary } from '../dictionary';

export default {
  databaseAnswer: 'Datenbankantwort',
  database: 'Datenbank',
  details: 'Details',
  closeDatabaseAnswer: 'Datenbankantwort schließen',
  answerTitle: 'Titel der Antwort',
  doubleClickToRename: 'Zum Umbenennen doppelklicken',
  titleDoubleClickToRename: '{{title}} · Zum Umbenennen doppelklicken',
  resizeDatabaseAnswer: 'Größe der Datenbankantwort ändern',
  loadingAnswer: 'Antwort wird geladen',
  loadingAnswerValue: 'Antwort wird geladen …',
  answerUnavailable: 'Antwort nicht verfügbar',
  recordCount: {
    one: '{{count}} Datensatz',
    other: '{{count}} Datensätze',
  },

  questionResults: 'Ergebnisse zur Frage',
  partialAnswer:
    'Teilantwort: „{{tables}}“ überschreitet das Datenlimit. Die Summen können unvollständig sein.',
  noMatchingRecords:
    'Keine passenden Datensätze. Stellen Sie eine allgemeinere Frage.',
  showingFirstResults: '100 von {{count}} Ergebnissen werden angezeigt',
  viewData: 'Daten anzeigen',
  empty: 'Leer',
  true: 'Wahr',
  false: 'Falsch',
  unknownOption: 'Unbekannte Option',

  peopleCount: { one: '{{count}} Person', other: '{{count}} Personen' },
  documentCount: { one: '{{count}} Dokument', other: '{{count}} Dokumente' },
  taskCount: { one: '{{count}} Aufgabe', other: '{{count}} Aufgaben' },
  channelCount: { one: '{{count}} Kanal', other: '{{count}} Kanäle' },
  projectCount: { one: '{{count}} Projekt', other: '{{count}} Projekte' },
  chatCount: { one: '{{count}} Chat', other: '{{count}} Chats' },
  emailCount: { one: '{{count}} E-Mail', other: '{{count}} E-Mails' },
  companyCount: {
    one: '{{count}} Unternehmen',
    other: '{{count}} Unternehmen',
  },
  contactCount: { one: '{{count}} Kontakt', other: '{{count}} Kontakte' },
  callCount: { one: '{{count}} Anruf', other: '{{count}} Anrufe' },
  eventCount: { one: '{{count}} Termin', other: '{{count}} Termine' },
  linkedRecordCount: {
    one: '{{count}} verknüpfter Datensatz',
    other: '{{count}} verknüpfte Datensätze',
  },
  itemCount: { one: '{{count}} Element', other: '{{count}} Elemente' },

  chartTitle: '{{values}} nach {{label}}',
  chartTitleSplit: '{{values}} nach {{label}} und {{split}}',
  chartOther: 'Sonstige',
  chartOtherTip: {
    one: 'Sonstige ({{count}} Kategorie)',
    other: 'Sonstige ({{count}} Kategorien)',
  },
  chartMoreValues: {
    one: '+{{count}} weiterer Wert',
    other: '+{{count}} weitere Werte',
  },
  chartOmitted: {
    one: '{{count}} Datensatz ohne Wert in „{{column}}“ wird nicht angezeigt.',
    other:
      '{{count}} Datensätze ohne Wert in „{{column}}“ werden nicht angezeigt.',
  },
  chartNeedsColumns:
    'Ein Diagramm benötigt eine Spalte mit Beschriftungen und eine mit Zahlen.',
  chartNoRecords: 'Keine passenden Datensätze für das Diagramm.',
  chartColumnsUnavailable:
    'Die Spalten für dieses Diagramm sind nicht verfügbar. Passen Sie die Frage an oder sehen Sie sich die Ergebnistabelle an.',
  chartTooManyCategories:
    'Dieses Ergebnis hat mehr als 20 Kategorien. Wählen Sie ein Balkendiagramm oder fragen Sie nach weniger Gruppen.',
  chartTooManyPoints:
    'Dieses Ergebnis hat mehr als 300 Datenpunkte. Fragen Sie nach einer Zusammenfassung oder einem kürzeren Zeitraum.',
  chartNeedsNumbers:
    'Ein Diagramm benötigt Zahlenwerte. Sehen Sie sich die Tabelle an oder fragen Sie nach einer Zusammenfassung in Zahlen.',
  chartNoNumbers: 'Keine Zahlenwerte für das Diagramm vorhanden.',
  pieNeedsOneSeries:
    'Ein Kreisdiagramm benötigt genau eine Datenreihe mit Werten ab null. Wählen Sie ein Balkendiagramm, um diese Werte zu vergleichen.',
  pieNeedsPositive:
    'Ein Kreisdiagramm benötigt mindestens einen Wert über null.',
  chartFailed:
    'Das Diagramm konnte nicht geladen werden. Die Daten stehen unten.',
  chartTooManyGroups:
    'Dieses Diagramm hat mehr als {{max}} Gruppen. Fragen Sie nach weniger Gruppen oder sehen Sie sich die Tabelle an.',

  databaseQuestion: 'Frage zur Datenbank',
  findingAnswer: 'Antwort wird ermittelt …',
  viewSql: 'SQL anzeigen',
  refresh: 'Aktualisieren',
} satisfies NonNullable<PartialDictionary['databaseAnswers']>;
