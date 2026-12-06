import type { PartialDictionary } from '../dictionary';

export default {
  notifyEverything: 'Alles',
  notifyWhenNeeded: 'Nur wenn ich gebraucht werde',
  kindTurnEnded: 'Durchgang beendet',
  kindWaitingForInput: 'Wartet auf Eingabe',
  kindPings: 'Pings',
  unnamedSession: 'diese Sitzung',
} satisfies NonNullable<PartialDictionary['agentNotificationSettings']>;
