import type { PartialDictionary } from '../dictionary';

export default {
  priceBreakdown: 'Preisübersicht',
  catalogPrice:
    'Neue Computer: {{price}}. Ihr vereinbarter Preis bleibt unverändert.',
  proration:
    'Wird für den Rest des Abrechnungszeitraums anteilig über Ihr Teamabo abgerechnet.',
  noCharge: 'Für Ihr Teamabo fallen keine zusätzlichen Kosten an.',
  invoiceNote:
    'Aktuelle laufende Kosten. Anteilige Beträge, Guthaben und Steuern können Ihre nächste Rechnung ändern.',
  buyPriced: 'Kaufen · {{price}}',
  buyIncluded: 'Kaufen',
  breakdown: 'Abo-Übersicht',
  currentSubscription: 'Aktuelles Abo · pro {{interval}}',
  humanSeats: 'Plätze für Personen',
  paidSeats: {
    one: '{{count}} bezahlter Platz',
    other: '{{count}} bezahlte Plätze',
  },
  computer: 'Computer',
  sizedComputer: 'Computer · {{size}}',
  computerName: '{{name}} · {{size}}',
  included: 'Für das Macro-Team inbegriffen',
  alive: 'Aktiv',
  settingUp: 'Wird eingerichtet…',
  failed: 'Fehlgeschlagen',
  starting: 'Wird gestartet…',
  unhealthy: 'Keine Antwort',
  stopping: 'Wird angehalten',
  stopped: 'Angehalten',
  released: 'Freigegeben',
  statusUnavailable: 'Status nicht verfügbar',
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
