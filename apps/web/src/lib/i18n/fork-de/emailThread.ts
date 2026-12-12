import type { PartialDictionary } from '../dictionary';

export default {
  draftInstruction:
    'Geben Sie an, was Macro schreiben soll, oder drücken Sie die Eingabetaste, um Macro entscheiden zu lassen.',
  rewriteInstruction: 'Wie soll Macro den Entwurf ändern?',
  cancelDraftInstruction: 'Abbrechen',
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
  draftReply: 'Antwort entwerfen',
  writingReply: 'Antwort wird geschrieben…',
  draftReplyFailed: 'Antwort konnte nicht entworfen werden',
  draftReplyRetry: 'Erneut versuchen',
  draftReplyExists: 'Dieser Thread hat bereits einen Entwurf',
  deleteDraft: 'Entwurf löschen',
  deleteDraftFailed: 'Entwurf konnte nicht gelöscht werden',
  deleteDraftScheduled:
    'Brechen Sie den geplanten Versand ab, bevor Sie diesen Entwurf löschen.',
} satisfies NonNullable<PartialDictionary['emailThread']>;
