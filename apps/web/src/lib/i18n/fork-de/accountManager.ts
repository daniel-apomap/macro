import type { PartialDictionary } from '../dictionary';

export default {
  requestAction: 'Kontoverwaltung',
  requestDialogTitle: 'Kontoverwaltung',
  askToBeManaged: '{{name}} bitten, mein Konto zu verwalten',
  askToBeManagedWarning:
    '{{name}} erhält vollen Zugriff auf Ihr Konto, bis Sie ihn unter Einstellungen → Kontoverwaltung widerrufen.',
  askToManage: 'Verwaltung des Kontos von {{name}} anfragen',
  askToManageWarning:
    'Wenn {{name}} zustimmt, erhält Ihr Konto ein Token mit vollem Zugriff auf das angefragte Konto.',
  requestSent: 'Anfrage gesendet',
  requestFailed: 'Anfrage konnte nicht gesendet werden',
  cancel: 'Abbrechen',

  cardTitleManaged: '{{name}} möchte Ihr Konto verwalten',
  cardTitleManager: 'Anfrage: Möchten Sie das Konto von {{name}} verwalten?',
  cardOwnRequestManaged: 'Sie haben {{name}} gebeten, Ihr Konto zu verwalten',
  cardOwnRequestManager:
    'Sie haben angefragt, das Konto von {{name}} zu verwalten',
  cardApprovedManaged: '{{name}} kann jetzt ein Token für Ihr Konto anzeigen',
  cardApprovedManager:
    'Sie können Ihr Token für das Konto von {{name}} anzeigen',
  cardActiveManaged: '{{name}} verwaltet Ihr Konto',
  cardActiveManager: 'Sie verwalten das Konto von {{name}}',
  cardDeclined: 'Diese Anfrage wurde abgelehnt',
  cardRevoked: 'Dieser Zugriff wurde beendet',
  cardExpired: 'Diese Anfrage ist abgelaufen',
  cardUnavailable: 'Diese Anfrage ist nicht verfügbar',
  cardWaiting: 'Antwort ausstehend',
  cardFullAccess: 'Voller Zugriff bis zum Widerruf',
  cardExpires: 'Läuft am {{date}} ab, wenn das Token nicht angezeigt wird',

  approve: 'Genehmigen',
  decline: 'Ablehnen',
  withdraw: 'Zurückziehen',
  revealToken: 'Token anzeigen',
  actionFailed: 'Ein Fehler ist aufgetreten. Versuchen Sie es erneut.',

  confirmTitle: 'Kontoverwaltung genehmigen',
  confirmManaged:
    '{{name}} erhält ein Token mit vollem Zugriff auf Ihr Konto, einschließlich Ihrer Dokumente und Nachrichten. Ausgenommen sind die Einstellungen zur Kontoverwaltung, API-Schlüssel, die Anmeldung und das Löschen des Kontos. Der Zugriff gilt, bis Sie ihn unter Einstellungen → Kontoverwaltung widerrufen.',
  confirmManager:
    'Sie erhalten ein Token mit vollem Zugriff auf das Konto von {{name}}.',

  tokenTitle: 'Ihr Token',
  tokenLabel: 'SDK-Token',
  tokenHelp: 'Wird nur einmal angezeigt',
  tokenWarning:
    'Speichern Sie dieses Token jetzt. Es kann nicht erneut angezeigt werden. Wenn Sie es verlieren, müssen Sie den Zugriff erneut anfragen.',
  done: 'Erledigt',

  pageTitle: 'Zugriff zur Kontoverwaltung',
  settingsTitle: 'Kontoverwaltung',
  settingsDescription:
    'Agentenkonten mit vollem Zugriff auf Ihr Konto. Ein Widerruf macht das jeweilige Token sofort ungültig. Bereits erstellte Inhalte bleiben erhalten.',
  settingsEmpty: 'Niemand verwaltet Ihr Konto.',
  settingsLoadFailed: 'Kontoverwaltung konnte nicht geladen werden.',
  settingsGranted: 'Token angezeigt: {{time}}',
  settingsLastUsed: 'Zuletzt verwendet: {{time}}',
  settingsNeverUsed: 'Noch nicht verwendet',
  settingsAwaitingClaim: 'Genehmigt. Token noch nicht angezeigt.',
  revoke: 'Widerrufen',
  revokeTitle: 'Zugriff zur Kontoverwaltung widerrufen',
  revokeConfirm:
    '{{name}} verliert sofort den Zugriff auf Ihr Konto. Bereits erstellte Inhalte bleiben erhalten.',
  revokeFailed: 'Zugriff konnte nicht widerrufen werden',
  rowNone: 'Verwaltet Ihr Konto nicht',
  request: 'Anfragen',
} satisfies NonNullable<PartialDictionary['accountManager']>;
