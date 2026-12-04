import type { PartialDictionary } from '../dictionary';

export default {
  toggle: 'Benachrichtigungen in diesem Kanal',
  title: 'Ungelesen',
  markDone: 'Als erledigt markieren',
  markStackDone: 'Als erledigt markieren: {{label}}',
  markAllDone: 'Alle als erledigt markieren',
  markDoneFailed: 'Konnte nicht als erledigt markiert werden',
  loadFailed: 'Diese Benachrichtigungen konnten nicht geladen werden',

  someone: 'Jemand',
  messagesFromOne: {
    one: 'Neue Nachricht von {{name}}',
    other: 'Neue Nachrichten von {{name}}',
  },
  messagesFromTwo: 'Neue Nachrichten von {{first}} und {{second}}',
  messagesFromMany: {
    one: 'Neue Nachrichten von {{name}} und {{count}} weiteren Person',
    other: 'Neue Nachrichten von {{name}} und {{count}} weiteren Personen',
  },
  repliesFromOne: {
    one: 'Antwort im Thread von {{name}}',
    other: 'Antworten im Thread von {{name}}',
  },
  repliesFromTwo: 'Thread-Antworten von {{first}} und {{second}}',
  repliesFromMany: {
    one: 'Thread-Antworten von {{name}} und {{count}} weiteren Person',
    other: 'Thread-Antworten von {{name}} und {{count}} weiteren Personen',
  },
  mentioned: '{{name}} hat Sie erwähnt',
  mentionedInThread: '{{name}} hat Sie in einem Thread erwähnt',
} satisfies NonNullable<PartialDictionary['channelNotificationStacks']>;
