import type { PartialDictionary } from '../dictionary';

export default {
  runNow: 'Jetzt ausführen',
  turnOn: 'Aktivieren',
  turnOff: 'Deaktivieren',
  runStarted: 'Lauf gestartet',
  runFailed: 'Der Lauf konnte nicht gestartet werden',
  appsNotConnected: {
    one: 'Diese Routine benötigt eine Verbindung zu {{apps}}. Stellen Sie sie auf der Routinen-Seite unter „Verbindungen“ her und führen Sie die Routine erneut aus.',
    other:
      'Diese Routine benötigt Verbindungen zu {{apps}}. Richten Sie fehlende Verbindungen auf der Routinen-Seite unter „Verbindungen“ ein und führen Sie die Routine erneut aus.',
  },
  appsUnsupported: {
    one: 'Der Agent dieser Routine kann keine Apps verwenden. Entfernen Sie {{apps}} aus der Routine oder wählen Sie einen anderen Agenten. Führen Sie die Routine dann erneut aus.',
    other:
      'Der Agent dieser Routine kann keine Apps verwenden. Entfernen Sie {{apps}} aus der Routine oder wählen Sie einen anderen Agenten. Führen Sie die Routine dann erneut aus.',
  },
  duplicated: 'Dupliziert',
  duplicateFailed: 'Die Routine konnte nicht dupliziert werden',
  keepFailed: 'Die Routine konnte nicht übernommen werden',
} satisfies NonNullable<PartialDictionary['routineMenu']>;
