import type { PartialDictionary } from '../dictionary';

export default {
  reply: 'Antworten',
  replyPlaceholder: 'Antworten…',
  replyAll: 'Allen antworten',
  forward: 'Weiterleiten',
  previousEmail: 'Vorherige E-Mail',
  nextEmail: 'Nächste E-Mail',
  markDone: 'Als erledigt markieren',
  markNotDone: 'Als nicht erledigt markieren',
  showFullSubject: 'Vollständigen Betreff anzeigen',
  showLess: 'Weniger anzeigen',
} satisfies NonNullable<PartialDictionary['emailThread']>;
