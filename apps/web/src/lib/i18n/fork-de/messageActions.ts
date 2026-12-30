import type { PartialDictionary } from '../dictionary';

export default {
  openInChannel: 'Im Kanal öffnen',
  copyText: 'Text kopieren',
  copyLink: 'Link kopieren',
  copyTextFailed: 'Nachricht konnte nicht kopiert werden',
  copyLinkFailed: 'Link konnte nicht kopiert werden',
  moreActions: 'Weitere Aktionen',
  task: 'Aufgabe',
  chatWithAgent: 'Mit Agent chatten',
  reply: 'Antworten',
  edit: 'Bearbeiten',
  delete: 'Löschen',
} satisfies NonNullable<PartialDictionary['messageActions']>;
