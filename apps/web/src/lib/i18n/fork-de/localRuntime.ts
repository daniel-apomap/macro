import type { PartialDictionary } from '../dictionary';

export default {
  staleCredential:
    'Der Zugriff dieses Agenten auf Macro ist veraltet. Ihre nächste Nachricht startet ihn mit neuem Zugriff neu, sobald er untätig ist.',
  staleCredentialHint:
    'Seine Macro-Werkzeuge werden bis zum Neustart abgelehnt. Solange er noch beschäftigt ist, erreicht ihn Ihre Nachricht unverändert.',
} satisfies NonNullable<PartialDictionary['localRuntime']>;
