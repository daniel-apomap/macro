import type { PartialDictionary } from '../dictionary';

export default {
  people: 'Personen',
  agents: 'Agenten',
  agentsNote:
    'Agenten beginnen sofort mit der zugewiesenen Aufgabe und nutzen dafür Ihr KI-Kontingent.',
  worksAutomatically: 'Arbeitet automatisch',
  worksAutomaticallyRole: 'arbeitet automatisch',
  projectAgent: 'Projektagent',
  replaces: 'Ersetzt {{name}}',
  createAgent: 'Agenten erstellen',
  assignToAgent: 'Agenten zuweisen',
  searchAgents: 'Agenten suchen…',
  noAgents: 'Keine Agenten gefunden',
  confirmTitle: '{{agent}} zu {{project}} hinzufügen?',
  confirmBody:
    '{{agent}} bearbeitet ab jetzt jede Aufgabe, die in {{project}} erstellt oder dorthin verschoben wird. Dafür wird Ihr KI-Kontingent genutzt.',
  confirmScope:
    'Ein privater Agent bearbeitet nur Aufgaben, die sein Inhaber hinzufügt. Wählen Sie einen Teamagenten, wenn er auch Aufgaben anderer Teammitglieder bearbeiten soll.',
  confirmExisting: {
    one: 'Die bereits vorhandene Aufgabe wird nicht zugewiesen.',
    other:
      'Die {{count}} bereits vorhandenen Aufgaben werden nicht zugewiesen.',
  },
  confirmAdd: 'Agenten hinzufügen',
  thisProject: 'dieses Projekt',
} satisfies NonNullable<PartialDictionary['agentAssignee']>;
