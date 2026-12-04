import type { PartialDictionary } from '../dictionary';

export default {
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
