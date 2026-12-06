import type { PartialDictionary } from '../dictionary';

export default {
  cardLabel: '{{agent}}: {{request}}',
  needs_login: 'Benötigt eine Anmeldung',
  needs_login_for: 'Benötigt eine Anmeldung für {{host}}',
  needs_card: 'Benötigt eine Karte',
  needs_card_for: 'Benötigt eine Karte für {{host}}',
  needs_code: 'Benötigt einen Bestätigungscode',
  needs_code_for: 'Benötigt einen Bestätigungscode für {{host}}',
  needs_api_key: 'Benötigt einen API-Schlüssel',
  needs_api_key_for: 'Benötigt einen API-Schlüssel für {{host}}',
  purposeLabel: 'Begründung des Agenten',
  chooseFromVault: 'Aus dem Tresor wählen',
  addNew: 'Neu hinzufügen',
  decline: 'Ablehnen',
  moreActions: 'Weitere Antwortmöglichkeiten',
  waitingFor: 'Wartet auf {{name}}',
  waitingForMany: {
    one: 'Wartet auf {{name}} und {{count}} weitere Person',
    other: 'Wartet auf {{name}} und {{count}} weitere Personen',
  },
  waitingForOwner: 'Wartet auf den Eigentümer des Agenten',
  shared: '{{item}} geteilt · von {{name}} · {{when}}',
  sharedItem: 'Ein Tresoreintrag',
  pendingReview: 'Zur Freigabe an die Prüfer des Eintrags gesendet',
  declined: 'Von {{name}} abgelehnt',
  expired: 'Abgelaufen · erneut anfragen',
  unavailable: 'Diese Anfrage ist nicht mehr verfügbar',
  someone: 'Jemand',
  you: 'Sie',
  answerForbidden: 'Sie können diese Anfrage nicht beantworten',
  answerFailed:
    'Die Anfrage konnte nicht beantwortet werden. Versuchen Sie es erneut.',
  answerSettled:
    'Diese Anfrage wurde bereits beantwortet, abgelehnt oder ist abgelaufen.',
  pickerTitle: 'Aus Ihrem Tresor wählen',
  pickerHint:
    'Der Agent erhält den ausgewählten Eintrag. Sein Wert wird hier nie angezeigt.',
  pickerLoading: 'Ihr Tresor wird geladen…',
  pickerFailed: 'Ihr Tresor konnte nicht geladen werden',
  pickerEmpty: 'Nichts in Ihrem Tresor passt zu dieser Anfrage',
  pickerSearch: 'Tresor durchsuchen',
  pickerMore:
    'Nicht alle Einträge werden angezeigt. Suchen Sie, um weitere zu finden.',
  sharesNow: 'Wird sofort geteilt',
  goesToReview: 'Muss geprüft werden',
  addedBy: 'Hinzugefügt von {{name}}',
  showAllSites: 'Andere Websites anzeigen',
  showMatchingSites: 'Nur {{host}}',
  newItemTitle: 'Zum Tresor hinzufügen',
  newItemHint:
    'Wird in Ihrem Tresor gespeichert und dann mit dem Agenten geteilt.',
  saveAndShare: 'Speichern und teilen',
  cancel: 'Abbrechen',
  saveFailed:
    'Der Eintrag konnte nicht gespeichert werden. Versuchen Sie es erneut.',
} satisfies NonNullable<PartialDictionary['agentRequests']>;
