export default {
  // Company
  setupDescription: 'What your documents say, and where results go.',
  company: 'Your company',
  companyName: 'Company name',
  phone: 'Phone',
  country: 'Country',
  logo: 'Logo',
  logoHint:
    'PNG or JPEG, at most 512 KB. Shown on the PDF and to your customer.',
  chooseImage: 'Choose image',
  removeImage: 'Remove',
  color: 'Color',
  footer: 'At the foot of every page',
  footerHint: 'Register, tax number and bank details',

  // Quotes
  documents: 'Quotes',
  prefix: 'Number starts with',
  firstNumber: 'Next number at least',
  firstNumberHint: 'To go on from an earlier system',
  validDays: 'Valid for days',
  taxPercent: 'VAT in percent',
  paymentDays: 'Payable within days',
  language: 'Language of documents',
  german: 'German',
  english: 'English',
  terms: 'More terms',
  termsHint: 'Printed below the standard terms. One per line.',
  orderPrefix: 'Orders start with',
  supplyPrefix: 'Supply orders start with',

  // Customer page
  customerPage: 'The customer’s page',
  customerPageDetail:
    'Customers see only their own quote, through a secret link that you can end.',
  imprintUrl: 'Imprint',
  privacyUrl: 'Privacy',
  sourceUrl: 'Source code',
  sourceUrlHint:
    'The licence of Macro asks for this link on pages outsiders can use.',
  wrongUrl: 'Links start with https://',

  // Hand-over
  handover: 'Messages and deals',
  channel: 'Channel for quotes and shipping',
  channelHint:
    'Messages carry the number, the company and a link, never prices.',
  noChannel: 'No channel',
  pipeline: 'Deals follow the quotes in',
  noPipeline: 'No pipeline',
  stageField: 'Stages are in',
  pipelinesFailed: 'The pipelines could not be loaded',
  stageSent: 'Quote is sent',
  stageTrial: 'New customer has signed',
  stageWon: 'Existing customer has signed',
  stageLost: 'Quote is declined',
  noStage: 'Leave the stage as it is',
  amountField: 'Amount goes to',
  noAmount: 'No field',

  // DHL
  dhl: 'DHL',
  dhlDetail:
    'Access data is stored encrypted and never shown again. DHL approves the app after a test before real labels work.',
  dhlAccount: 'Access data',
  dhlMode: 'Mode',
  modeSample: 'Sample',
  modeSandbox: 'DHL test system',
  modeLive: 'Live',
  modeSampleHint: 'Labels are printed without DHL, to practise packing.',
  modeSandboxHint: 'Labels come from DHL’s test system and are not valid.',
  modeLiveHint: 'Every label is a real parcel.',
  labelFormat: 'Label printer',
  formatSheet: 'Sheet A4',
  formatThermal: 'Thermal label 103 × 150 mm',
  billingNumber: 'Billing number',
  billingNumberHint: '14 characters, from your contract',
  apiKey: 'API key',
  apiSecret: 'API secret',
  dhlUser: 'User',
  dhlPassword: 'Password',
  dhlUserHint: 'From the DHL business customer portal',
  dhlKeyHint: 'From the DHL developer portal',
  checkDetail: 'Nothing is ordered',
  check: 'Test connection',
  checked: 'DHL accepts account, contract and sender',

  // Payment services
  payment: 'Payment service for the forecast',
  paymentDetail:
    'Macro only reads contracts and payments. With both connected, Mollie is used.',
  stripeHint:
    'A restricted key with read access to subscriptions, invoices, customers and prices',
  mollieHint:
    'An API key or access token that may read subscriptions, customers and payments',
  key: 'Key',
  connected: 'Connected',
  notConnected: 'Not connected',
  replace: 'Replace',
  connect: 'Connect',
  connectTo: 'Connect {{name}}',
  disconnect: 'Disconnect',
  connectionSaved: '{{name}} connected',
  connectionRemoved: '{{name}} disconnected',
  saved: 'All changes are saved',
  saving: 'Saving…',
  wrongEmail: 'This is not an email address',
  wrongPrefix: 'At most 10 capital letters, digits or hyphens',
  wrongBillingNumber:
    '14 characters without spaces: 10 digits, then digits or capital letters',
  loadFailed: 'Could not load the settings',
};
