import type { PartialDictionary } from '../dictionary';

export default {
  draftSection: 'Routine entwerfen',
  describe: 'Beschreiben Sie Ihre Routine',
  tryExample: 'Probieren Sie „{{example}}“',
  exampleMeetings:
    'Fasse jeden Werktag um 9 Uhr die heutigen Besprechungen zusammen',
  exampleInvoices: 'Markiere eingehende Rechnungen mit „Finanzen“',
  exampleTasks: 'Fasse freitags meine offenen Aufgaben zusammen',
  exampleMentions: 'Erstelle eine Folgeaufgabe, wenn ich im Chat erwähnt werde',
  describePlaceholder:
    'Beschreiben Sie, was wann passieren soll. „Wenn eine Rechnung eintrifft, markiere sie mit ‚Finanzen‘ und erstelle eine Aufgabe für die Zahlung.“',
  draftIt: 'Entwurf erstellen',
  draftingRequest: 'Entwurf wird erstellt…',
  drafting: 'Routine wird entworfen',
  draftingMany: {
    one: '{{count}} Routine wird entworfen',
    other: '{{count}} Routinen werden entworfen',
  },
  findingNames: 'Genannte Elemente werden gesucht',
  writingSteps: 'Schritte werden formuliert',
  checkingRuns: 'Ausführung wird geprüft',
  fixingProblems: 'Gefundene Probleme werden behoben',
  finishingUp: 'Entwurf wird fertiggestellt',
  readyTitle: 'Routinenentwurf ist fertig',
  review: 'Prüfen',
  failedTitle: 'Für diese Routine konnte kein Entwurf erstellt werden',
  editRequest: 'Anfrage bearbeiten',
  openFailed: 'Der Entwurf konnte nicht geöffnet werden',
} satisfies NonNullable<PartialDictionary['routineDrafts']>;
