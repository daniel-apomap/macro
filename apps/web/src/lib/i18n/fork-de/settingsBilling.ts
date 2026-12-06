import type { PartialDictionary } from '../dictionary';

export default {
  priceBreakdown: 'Preisübersicht',
  invoiceNote:
    'Aktuelle laufende Kosten. Anteilige Beträge, Guthaben und Steuern können Ihre nächste Rechnung ändern.',
  breakdown: 'Abo-Übersicht',
  currentSubscription: 'Aktuelles Abo · pro {{interval}}',
  humanSeats: 'Plätze für Personen',
  paidSeats: {
    one: '{{count}} bezahlter Platz',
    other: '{{count}} bezahlte Plätze',
  },
  unitPrice: {
    one: '{{count}} × {{amount}} pro {{interval}}',
    other: '{{count}} × {{amount}} pro {{interval}}',
  },
  items: {
    one: '{{count}} Abo-Position',
    other: '{{count}} Abo-Positionen',
  },
  total: 'Gesamt pro {{interval}}',
  nextInvoice: 'Nächste Rechnung',
  dateUnavailable: 'Datum nicht verfügbar',
  noInvoice: 'Keine anstehende Rechnung',
  month: 'Monat',
  year: 'Jahr',
  loading: 'Abo-Übersicht wird geladen…',
} satisfies NonNullable<PartialDictionary['settingsBilling']>;
