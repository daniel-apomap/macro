import type { PartialDictionary } from '../dictionary';

export default {
  moreActions: 'Weitere Aktionen',
  open: 'Öffnen',
  emailThread: 'E-Mail-Thread',
  emailThreadUnavailable: 'Sie können diesen Thread nicht öffnen',
  noSubject: '(Kein Betreff)',
  andMore: {
    one: '{{names}} und {{count}} weitere Person',
    other: '{{names}} und {{count}} weitere',
  },
  loadingEmail: 'E-Mail wird geladen',
  agentMailbox: 'Postfach von {{agent}}',
  agentMailboxUnnamed: 'Postfach des Agenten',
  mailFromTo: 'Von {{from}} an {{to}}',
  attachments: {
    one: '{{count}} Anhang',
    other: '{{count}} Anhänge',
  },
  askToReply: '{{agent}} um eine Antwort bitten',
  replyDraft: 'Antwort auf „{{subject}}“: ',
  openInMailPane: 'Im Mail-Bereich öffnen',
  mailUnavailable: 'E-Mail aus dem Postfach von {{agent}}',
  mailUnavailableUnnamed: 'E-Mail aus dem Postfach eines Agenten',
  mailFailed: 'Diese E-Mail konnte nicht geladen werden',
  retry: 'Erneut versuchen',
} satisfies NonNullable<PartialDictionary['agentCards']>;
