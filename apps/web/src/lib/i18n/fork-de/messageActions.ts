import type { PartialDictionary } from '../dictionary';

export default {
  openInChannel: 'Im Kanal öffnen',
  copyText: 'Text kopieren',
  copyLink: 'Link kopieren',
  copyTextFailed: 'Nachricht konnte nicht kopiert werden',
  copyLinkFailed: 'Link konnte nicht kopiert werden',
} satisfies NonNullable<PartialDictionary['messageActions']>;
