import type { PartialDictionary } from '../dictionary';

export default {
  sharing: 'Rechnerfreigabe',
  share: 'Teilen',
  shareTitle: '„{{name}}“ teilen',
  shareRequests: {
    one: 'Teilen, {{count}} Zugriffsanfrage',
    other: 'Teilen, {{count}} Zugriffsanfragen',
  },
  pendingRequests: {
    one: '{{count}} Anfrage',
    other: '{{count}} Anfragen',
  },
  yourRuntimes: 'Ihre Rechner',
  teammatesRuntimes: 'Rechner von Teammitgliedern',
  teammatesRuntimesHint:
    'Diese Rechner gehören Teammitgliedern. Bitten Sie den jeweiligen Inhaber um Zugriff, wenn Sie darauf Agenten ausführen möchten.',
  yourAccess: 'Ihr Zugriff: {{access}}',
  accessNone: 'Kein Zugriff',
  private: 'Privat',
  options: 'Optionen',
  optionsTitle: 'Optionen für „{{name}}“',
  dontAskBeforeActing: 'Ohne Rückfrage handeln',
  dontAskBeforeActingHint:
    'Bei Agenten mit der Einstellung „Immer ohne Rückfrage“ werden Werkzeugaufrufe ab dem nächsten Zug automatisch genehmigt.',
  dontAskBeforeActingOwnerOnly: 'Nur der Inhaber kann das ändern.',
  dontAskConfirmTitle: 'Ohne Rückfrage handeln?',
  dontAskConfirmBody:
    'Agenten dürfen dann ohne Genehmigung Befehle ausführen und Dateien auf diesem Rechner bearbeiten. Aktivieren Sie diese Option nur, wenn Sie allen vertrauen, die auf diesem Rechner Agenten erstellen können.',
  dontAskConfirm: 'Aktivieren',
  dontAskFailed:
    'Die Einstellung konnte nicht geändert werden. Versuchen Sie es erneut.',
  explain:
    'Mit Nutzungszugriff können Sie auf diesem Rechner Agenten ausführen, die seine Dateien und Zugangsdaten nutzen. Mit Lesezugriff können Sie Inhalte einsehen, aber keine Agenten ausführen. Sie können den Rechner nur mit Teammitgliedern teilen.',
  teamMachine: 'Teamrechner',
  teamMachineOn: 'Alle Mitglieder von „{{team}}“ dürfen diesen Rechner nutzen.',
  teamMachineOff: 'Nur Sie und die unten aufgeführten Personen haben Zugriff.',
  owner: 'Inhaber',
  role: 'Rolle',
  roleRead: 'Lesezugriff',
  roleUser: 'Nutzungszugriff',
  roleUserTeamMachine: 'Nutzungszugriff über den Teamrechner',
  resident: 'Hier eingerichtet',
  residentOwner: 'Auf diesem Rechner eingerichtet',
  people: 'Personen',
  addTeammates: 'Teammitglieder hinzufügen',
  filterTeammates: 'Teammitglieder filtern',
  noTeammates: 'Keine weiteren Teammitglieder zum Hinzufügen.',
  add: 'Hinzufügen',
  remove: 'Entfernen',
  requests: 'Zugriffsanfragen',
  viaAgent: 'Ein Agent hat in ihrem Namen Zugriff angefragt',
  approve: 'Genehmigen',
  deny: 'Ablehnen',
  loadFailed:
    'Die Zugriffsrechte konnten nicht geladen werden. Versuchen Sie es erneut.',
  writeFailed:
    'Die Zugriffsrechte konnten nicht geändert werden. Versuchen Sie es erneut.',
  shutDownTitle: {
    one: '„{{names}}“ herunterfahren?',
    other: '{{count}} Agenten herunterfahren?',
  },
  shutDownBody: {
    one: '{{names}} ist auf diesem Rechner eingerichtet und benötigt den Zugriff, um weiterzulaufen. Wenn Sie den Zugriff entziehen, wird der Agent heruntergefahren, bis der Zugriff wieder gewährt wird.',
    other:
      '{{names}} sind auf diesem Rechner eingerichtet und benötigen den Zugriff, um weiterzulaufen. Wenn Sie den Zugriff entziehen, werden die Agenten heruntergefahren, bis der Zugriff wieder gewährt wird.',
  },
  shutDownConfirm: 'Herunterfahren',
  online: 'Online',
  offline: 'Offline',
  runsOn: 'Läuft auf „{{name}}“',
  livesOn: 'Auf „{{name}}“ eingerichtet',
  requestAccess: 'Zugriff anfragen',
  requestedToUse: 'Zugriff auf „{{name}}“ angefragt',
  requestedToUseInline: 'hat Zugriff auf „{{name}}“ angefragt',
  pendingRequestsTitle: 'Offene Anfragen',
  requestSent: 'Zugriff angefragt. Der Inhaber wird benachrichtigt.',
  alreadyRequested:
    'Sie haben bereits Zugriff angefragt. Der Inhaber wurde benachrichtigt.',
  requestFailed:
    'Der Zugriff konnte nicht angefragt werden. Versuchen Sie es erneut.',
  stoppedNoAccess: 'Gestoppt: Kein Zugriff auf „{{name}}“',
  stoppedNoAccessHint:
    'Der Inhaber des Agenten hat keinen Zugriff mehr auf den Rechner, auf dem der Agent eingerichtet ist. Sobald der Zugriff wieder gewährt wird, läuft der Agent weiter.',
  requested: 'Angefragt',
  cancelRequest: 'Anfrage zurückziehen',
  requestDenied: 'Anfrage abgelehnt',
} satisfies NonNullable<PartialDictionary['runtimeSharing']>;
