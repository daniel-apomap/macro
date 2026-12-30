import type { PartialDictionary } from '../dictionary';

export default {
  selectRecipients: 'Empfänger auswählen',
  cannotAddSelf: 'Sie können sich nicht selbst hinzufügen.',
  scrollToBottom: 'Nach unten scrollen',
  scrollToTop: 'Nach oben scrollen',
} satisfies NonNullable<PartialDictionary['common']>;
