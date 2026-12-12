import type { PartialDictionary } from '../dictionary';

export default {
  finishing: 'Verbindung wird hergestellt…',
  connected:
    'Verbunden. Sie können diesen Tab schließen und zu Macro zurückkehren.',
  failed:
    'Verbindung fehlgeschlagen. Schließen Sie diesen Tab und versuchen Sie es in Macro erneut.',
  backToSettings: 'Zurück zu Integrationen',
} satisfies NonNullable<PartialDictionary['connectorCallback']>;
