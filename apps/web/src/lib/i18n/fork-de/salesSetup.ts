export default {
  // Company
  setupDescription:
    'Was auf Ihren Dokumenten steht und wohin Ergebnisse gehen.',
  company: 'Ihre Firma',
  companyName: 'Firmenname',
  phone: 'Telefon',
  country: 'Land',
  logo: 'Logo',
  logoHint:
    'PNG oder JPEG, höchstens 512 KB. Erscheint im PDF und bei Ihrem Kunden.',
  chooseImage: 'Bild auswählen',
  removeImage: 'Entfernen',
  color: 'Farbe',
  footer: 'Am Fuß jeder Seite',
  footerHint: 'Registergericht, Steuernummer und Bankverbindung',

  // Quotes
  documents: 'Angebote',
  prefix: 'Nummer beginnt mit',
  firstNumber: 'Nächste Nummer mindestens',
  firstNumberHint: 'Um an ein früheres System anzuschließen',
  validDays: 'Gültig in Tagen',
  taxPercent: 'MwSt. in Prozent',
  paymentDays: 'Zahlbar in Tagen',
  language: 'Sprache der Dokumente',
  german: 'Deutsch',
  english: 'Englisch',
  terms: 'Weitere Bedingungen',
  termsHint: 'Steht unter den Standardbedingungen. Eine je Zeile.',
  orderPrefix: 'Bestellungen beginnen mit',
  supplyPrefix: 'Nachschub beginnt mit',

  // Customer page
  customerPage: 'Seite für Kunden',
  customerPageDetail:
    'Kunden sehen nur ihr eigenes Angebot, über einen geheimen Link, den Sie sperren können.',
  imprintUrl: 'Impressum',
  privacyUrl: 'Datenschutz',
  customerMail: 'E-Mails an Kunden',
  mailbox: 'Absender für Kundenkommunikation',
  mailOff: 'E-Mail-Versand aus',
  mailboxHint:
    'Ein Postfach für Angebote, Nachfragen, unterschriebene Angebote und Sendungsverfolgung. Wer versendet, braucht Zugriff darauf. Die Kontaktadresse auf Dokumenten bleibt unverändert.',
  wrongUrl: 'Links beginnen mit https://',

  // Hand-over
  handover: 'Meldungen und Deals',
  channel: 'Kanal für Angebote und Versand',
  channelHint: 'Nachrichten enthalten Nummer, Firma und Link, nie Preise.',
  noChannel: 'Kein Kanal',
  pipeline: 'Deals folgen den Angeboten in',
  noPipeline: 'Keine Pipeline',
  stageField: 'Phasen stehen in',
  pipelinesFailed: 'Die Pipelines konnten nicht geladen werden',
  stageSent: 'Angebot ist gesendet',
  stageTrial: 'Neukunde hat unterschrieben',
  stageWon: 'Bestandskunde hat unterschrieben',
  stageLost: 'Angebot ist abgelehnt',
  noStage: 'Phase nicht ändern',
  amountField: 'Betrag steht in',
  noAmount: 'Kein Feld',

  // DHL
  dhl: 'DHL',
  dhlDetail:
    'Zugangsdaten werden verschlüsselt gespeichert und nie wieder angezeigt. Vor echten Etiketten gibt DHL die Anwendung nach einem Test frei.',
  dhlAccount: 'Zugangsdaten',
  dhlMode: 'Betriebsart',
  modeSample: 'Muster',
  modeSandbox: 'DHL-Testsystem',
  modeLive: 'Echter Versand',
  modeSampleHint: 'Etiketten entstehen ohne DHL, zum Üben.',
  modeSandboxHint:
    'Etiketten kommen aus dem Testsystem von DHL und sind nicht gültig.',
  modeLiveHint: 'Jedes Etikett ist ein echtes Paket.',
  labelFormat: 'Etikettendrucker',
  formatSheet: 'Blatt A4',
  formatThermal: 'Thermoetikett 103 × 150 mm',
  billingNumber: 'Abrechnungsnummer',
  billingNumberHint: '14 Stellen, aus Ihrem Vertrag',
  apiKey: 'API-Schlüssel',
  apiSecret: 'API-Geheimnis',
  dhlUser: 'Benutzer',
  dhlPassword: 'Passwort',
  dhlUserHint: 'Aus dem Post & DHL Geschäftskundenportal',
  dhlKeyHint: 'Aus dem DHL-Entwicklerportal',
  checkDetail: 'Dabei wird nichts bestellt',
  check: 'Verbindung testen',
  checked: 'DHL akzeptiert Konto, Vertrag und Absender',

  // Payment services
  payment: 'Zahlungsdienst für die Prognose',
  paymentDetail:
    'Macro liest nur Verträge und Zahlungen. Sind beide verbunden, gilt Mollie.',
  stripeHint:
    'Ein eingeschränkter Schlüssel mit Leserechten für Abos, Rechnungen, Kunden und Preise',
  mollieHint:
    'Ein API-Schlüssel oder Zugangstoken, das Abos, Kunden und Zahlungen lesen darf',
  key: 'Schlüssel',
  connected: 'Verbunden',
  notConnected: 'Nicht verbunden',
  replace: 'Ersetzen',
  connect: 'Verbinden',
  connectTo: '{{name}} verbinden',
  disconnect: 'Trennen',
  connectionSaved: '{{name}} verbunden',
  connectionRemoved: '{{name}} getrennt',
  saved: 'Alles gespeichert',
  saving: 'Speichert …',
  wrongEmail: 'Das ist keine E-Mail-Adresse',
  wrongPrefix: 'Höchstens 10 Großbuchstaben, Ziffern oder Bindestriche',
  wrongBillingNumber:
    '14 Stellen ohne Leerzeichen: 10 Ziffern, dann Ziffern oder Großbuchstaben',
  loadFailed: 'Die Einstellungen konnten nicht geladen werden',
};
