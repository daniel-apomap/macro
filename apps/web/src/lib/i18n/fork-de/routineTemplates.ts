import type { PartialDictionary } from '../dictionary';

export default {
  fromTemplateHeading: 'Aus der Vorlage von {{name}}',
  valuesInferred: {
    one: '{{count}} Vorlagenwert aus Ihrem Arbeitsbereich abgeleitet',
    other: '{{count}} Vorlagenwerte aus Ihrem Arbeitsbereich abgeleitet',
  },
  attentionSummary: {
    one: '{{inferred}}, {{count}} erfordert Ihre Aufmerksamkeit',
    other: '{{inferred}}, {{count}} erfordern Ihre Aufmerksamkeit',
  },
  filledSummary: {
    one: '{{inferred}}, {{count}} von Ihnen ausgefüllt',
    other: '{{inferred}}, {{count}} von Ihnen ausgefüllt',
  },
  allInferred: {
    one: 'Der {{count}} Vorlagenwert wurde aus Ihrem Arbeitsbereich abgeleitet',
    other: 'Alle {{count}} Vorlagenwerte aus Ihrem Arbeitsbereich abgeleitet',
  },
  fillIn: {
    one: 'Füllen Sie {{count}} Wert aus, um sie zu erstellen',
    other: 'Füllen Sie {{count}} Werte aus, um sie zu erstellen',
  },
  watchedChannels: 'Beobachtete Kanäle',
  watchedDocuments: 'Beobachtete Dokumente',
  watchedTasks: 'Beobachtete Aufgaben',
  watchedEmail: 'Beobachtete E-Mail-Threads',
  watchedCalls: 'Beobachtete Anrufe',
  watchedItems: 'Beobachtete Elemente',
  watchedProjects: 'Beobachtete Projekte',
  whenItRuns: 'Wann sie ausgeführt wird',
  missingMention: '{{item}} in den Anweisungen',
  missingAgent: 'Agent für Schritt {{step}}',
  createRoutine: 'Routine erstellen',
  creating: 'Wird erstellt…',
  viewTemplate: 'Vorlage anzeigen',
  openRoutine: 'Routine öffnen',
  someone: 'Jemand',
  cannotOpen:
    'Diese Vorlage kann in dieser Version von Macro nicht geöffnet werden.',
} satisfies NonNullable<PartialDictionary['routineTemplates']>;
