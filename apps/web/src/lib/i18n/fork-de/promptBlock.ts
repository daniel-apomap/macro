import type { PartialDictionary } from '../dictionary';

export default {
  label: 'Prompt',
  executablePrompt: 'Ausführbarer Prompt',
  agent: 'Agent für die Ausführung',
  auto: 'Automatisch',
  autoDescription: 'Wählt einen Chat- oder Coding-Agenten für den Prompt aus',
  agents: 'Agenten',
  codingAgents: 'Coding-Agenten',
  run: 'Ausführen',
  runPrompt: 'Prompt ausführen',
  confirmTitle: 'Diesen Prompt ausführen?',
  confirmBody:
    'Der Agent handelt in Ihrem Namen und kann Ihren Workspace lesen und ändern. Führen Sie nur Prompts von Personen aus, denen Sie vertrauen, und lesen Sie den gesamten Prompt, bevor Sie fortfahren.',
  proceed: 'Fortfahren',
  cancel: 'Abbrechen',
  unavailable:
    'Dieser Agent kann gerade nicht starten. Wählen Sie einen anderen Agenten.',
} satisfies NonNullable<PartialDictionary['promptBlock']>;
