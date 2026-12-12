import type { PartialDictionary } from '../dictionary';

export default {
  accounts: 'Konten',
  emailAccounts: 'E-Mail-Konten',
  inbox: 'Postfach',
  noInboxesConnected: 'Keine Postfächer verbunden',
  selectInbox: 'Postfach auswählen: {{inbox}}',
  switchInbox: 'Postfach wechseln: {{inbox}}',
  currentInbox: 'Postfach: {{inbox}}',
  fromInbox: 'von',
  alias: 'Alias',
  aliasOf: 'Alias von {{inbox}}',
  addressAliasOf: '{{address}}, Alias von {{inbox}}',
  removing: 'Wird entfernt…',
  removed: '{{address}} entfernt',
} satisfies NonNullable<PartialDictionary['emailAccounts']>;
