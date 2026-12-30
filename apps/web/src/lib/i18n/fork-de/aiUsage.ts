import type { PartialDictionary } from '../dictionary';

export default {
  dialogTitle: 'KI-Nutzung',
  dialogUsed: '{{percent}} % des Monatskontingents verbraucht',
  meterLabel: 'KI-Nutzung: {{percent}} % dieses Monats verbraucht',
  meterResets: 'Wird am {{date}} zurückgesetzt',
  meterOut: 'Kein KI-Guthaben mehr',
  low: 'Sie haben {{percent}} % Ihres monatlichen Limits verbraucht',
  lowShort: 'Geringes Kontingent',
  out: 'Kein KI-Guthaben mehr',
  outShort: 'Kontingent aufgebraucht',
  viewUsage: 'Nutzung anzeigen',
  agent:
    'Agentenkonten enthalten keine Macro-KI. Verwenden Sie einen eigenen Modellschlüssel.',
  agentShort: 'Keine Macro-KI',
} satisfies NonNullable<PartialDictionary['aiUsage']>;
