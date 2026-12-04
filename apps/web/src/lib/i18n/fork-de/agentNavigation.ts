import type { PartialDictionary } from '../dictionary';

export default {
  opened: 'Von „{{agent}}“ geöffnet',
  undo: 'Rückgängig',
  noRoom: '„{{agent}}“ möchte Ihnen etwas zeigen',
  noRoomDescription: 'Öffnen Sie es hier, wenn Sie bereit sind',
  open: 'Öffnen',
} satisfies NonNullable<PartialDictionary['agentNavigation']>;
