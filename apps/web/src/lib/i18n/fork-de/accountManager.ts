import type { PartialDictionary } from '../dictionary';

export default {
  requestAction: 'Kontoverwaltung',
  requestDialogTitle: 'Kontoverwaltung',
  askToBeManaged: '{{name}} bitten, mein Konto zu verwalten',
  askToBeManagedWarning:
    '{{name}} kann dann 30 Tage lang, oder bis eine Woche ohne Nutzung vergeht, Ihre E-Mails lesen und ordnen (nicht senden) sowie Ihre Dokumente, Aufgaben, Kanäle, Ihren Kalender und Ihre Datenbanken verwenden. Ändern, verlängern oder widerrufen Sie den Zugriff unter Einstellungen → Kontoverwaltung.',
  askToManage: 'Verwaltung des Kontos von {{name}} anfragen',
  askToManageWarning:
    'Wenn {{name}} zustimmt, kann dieses Konto im angefragten Konto handeln, beschränkt auf den dort gewählten Zugriff.',
  requestSent: 'Anfrage gesendet',
  requestFailed: 'Anfrage konnte nicht gesendet werden',
  cancel: 'Abbrechen',

  cardTitleManaged: '{{name}} möchte Ihr Konto verwalten',
  cardTitleManager: 'Anfrage: Möchten Sie das Konto von {{name}} verwalten?',
  cardOwnRequestManaged: 'Sie haben {{name}} gebeten, Ihr Konto zu verwalten',
  cardOwnRequestManager:
    'Sie haben angefragt, das Konto von {{name}} zu verwalten',
  cardApprovedManaged: 'Genehmigt. Warten auf den Start durch {{name}}',
  cardApprovedManager:
    'Genehmigt. Sie können jetzt mit der Verwaltung des Kontos von {{name}} beginnen',
  cardActiveManaged: '{{name}} verwaltet Ihr Konto',
  cardActiveManager: 'Sie verwalten das Konto von {{name}}',
  cardDeclined: 'Diese Anfrage wurde abgelehnt',
  cardRevoked: 'Dieser Zugriff wurde beendet',
  cardExpired: 'Diese Anfrage ist abgelaufen',
  cardUnavailable: 'Diese Anfrage ist nicht verfügbar',
  cardWaiting: 'Antwort ausstehend',
  cardFullAccess: 'Zugriff bis {{date}}',
  cardExpires: 'Läuft am {{date}} ab',

  approve: 'Genehmigen',
  decline: 'Ablehnen',
  withdraw: 'Zurückziehen',
  actionFailed: 'Ein Fehler ist aufgetreten. Versuchen Sie es erneut.',

  confirmTitle: 'Kontoverwaltung genehmigen',
  confirmManaged:
    '{{name}} kann dann in Ihrem Konto handeln, aber nur mit dem unten ausgewählten Zugriff und nie mit Ihren KI-Chats, CRM, Anrufen, Einstellungen, API-Schlüsseln oder Ihrer Anmeldung. Der Zugriff gilt 30 Tage oder bis eine Woche ohne Nutzung vergeht. Ändern, verlängern oder widerrufen Sie ihn unter Einstellungen → Kontoverwaltung.',
  confirmManager:
    'Sie können dann im Konto von {{name}} handeln, aber nur mit dem angefragten Zugriff.',

  pageTitle: 'Zugriff zur Kontoverwaltung',
  settingsTitle: 'Kontoverwaltung',
  settingsDescription:
    'Agentenkonten, die in Ihrem Konto handeln dürfen, jeweils beschränkt auf den von Ihnen gewährten Zugriff. Der Zugriff gilt 30 Tage und endet nach einer Woche ohne Nutzung. Verlängern Sie ihn, damit er weiter gilt. Ein Widerruf beendet ihn sofort. Bereits erstellte Inhalte bleiben erhalten.',
  settingsEmpty: 'Niemand verwaltet Ihr Konto.',
  settingsLoadFailed: 'Kontoverwaltung konnte nicht geladen werden.',
  settingsGranted: 'Aktiv seit {{date}}',
  settingsLastUsed: 'Zuletzt verwendet: {{time}}',
  settingsNeverUsed: 'Noch nicht verwendet',
  revoke: 'Widerrufen',
  revokeTitle: 'Zugriff zur Kontoverwaltung widerrufen',
  revokeConfirm:
    '{{name}} verliert sofort den Zugriff auf Ihr Konto. Bereits erstellte Inhalte bleiben erhalten.',
  revokeFailed: 'Zugriff konnte nicht widerrufen werden',
  rowNone: 'Verwaltet Ihr Konto nicht',
  request: 'Anfragen',
  cardAccessExpiredManaged:
    'Der Zugriff von {{name}} auf Ihr Konto ist abgelaufen',
  cardAccessExpiredManager:
    'Ihr Zugriff auf das Konto von {{name}} ist abgelaufen',
  cardAccessExpiredHint: 'Bitten Sie um eine Verlängerung',
  cardScopesRequested: 'Angefragt: {{scopes}}',
  cardScopes: 'Zugriff auf: {{scopes}}',
  renew: 'Verlängern',
  renewFailed: 'Der Zugriff konnte nicht verlängert werden',
  scopesLegend: 'Zugriff auf',
  scopesRequired: 'Wählen Sie mindestens einen Bereich.',
  scopeMailRead: 'E-Mails lesen',
  scopeMailReadDetail:
    'E-Mails lesen, suchen, ordnen und entwerfen sowie Kontakte sehen. Es wird nichts gesendet.',
  scopeMailSend: 'E-Mails senden',
  scopeMailSendDetail:
    'E-Mails in Ihrem Namen senden, planen und weiterleiten.',
  scopeDocuments: 'Dokumente',
  scopeDocumentsDetail: 'Dokumente, Projekte, Ordner und Kommentare.',
  scopeTasks: 'Aufgaben',
  scopeTasksDetail: 'Aufgaben und Aufgabenvorlagen.',
  scopeChannels: 'Kanäle',
  scopeChannelsDetail:
    'Kanäle, Direktnachrichten und Threads, mit Beiträgen in Ihrem Namen.',
  scopeCalendar: 'Kalender',
  scopeCalendarDetail:
    'Kalendertermine, einschließlich der Einladungen an Gäste.',
  scopeDatabases: 'Datenbanken',
  scopeDatabasesDetail: 'Datenbanken und ihre Zeilen.',
  identityTeam: 'Agent im Team {{team}}',
  identityCreatedBy: 'Erstellt von {{name}}',
  identityAddress: 'Adresse',
  identityTeamLabel: 'Team',
  identityCreatorLabel: 'Erstellt von',
  identityCreatorGone: 'Unbekannt',
  settingsAwaitingStart: 'Genehmigt. Warten auf den Start durch {{name}}.',
  editAccess: 'Zugriff bearbeiten',
  editAccessDescription:
    'Was {{name}} in Ihrem Konto verwenden darf. Änderungen gelten ab der nächsten Anfrage.',
  save: 'Speichern',
  settingsExpires: 'Läuft {{date}} ab',
  settingsExpired:
    'Abgelaufen. Verlängern Sie den Zugriff, damit wieder in Ihrem Namen gehandelt werden kann.',
  pastTitle: 'Früherer Zugriff',
  pastEmpty: 'Bisher hatte keine Kontoverwaltung Zugriff.',
  pastLoadFailed: 'Frühere Zugriffe konnten nicht geladen werden.',
  deletedAgent: 'Gelöschter Agent',
  loadMore: 'Mehr laden',
  endedRevokedByYou: 'Von Ihnen widerrufen {{time}}',
  endedRevokedByAgent: 'Vom Agenten beendet {{time}}',
  endedRevokedAutomatically: 'Automatisch widerrufen {{time}}',
  endedRevoked: 'Widerrufen {{time}}',
  endedDeclinedByYou: 'Von Ihnen abgelehnt {{time}}',
  endedDeclinedByAgent: 'Vom Agenten abgelehnt {{time}}',
  endedDeclined: 'Abgelehnt {{time}}',
  endedExpired: 'Abgelaufen {{time}}',
  endedReplaced: 'Durch einen neueren Zugriff ersetzt {{time}}',
  activityShow: 'Aktivität',
  activityHide: 'Aktivität ausblenden',
  activityEmpty: 'Noch keine Anfragen.',
  activityLoadFailed: 'Die Aktivität konnte nicht geladen werden.',
  activityUnmatched: 'Unbekannte Route',
  managedBy: 'Verwaltet von {{name}}',
  teamTitle: 'Kontoverwaltung',
  teamAllow: 'Kontoverwaltung erlauben',
  teamAllowDescription:
    'Agentenkonten dürfen Konten von Teammitgliedern verwalten, wenn das Mitglied zustimmt.',
  teamLoadFailed: 'Die Kontoverwaltung des Teams konnte nicht geladen werden.',
  teamSaveFailed: 'Die Einstellung konnte nicht geändert werden',
  teamTurnOffTitle: 'Kontoverwaltung ausschalten?',
  teamTurnOffBody:
    'Jeder Agent, der das Konto eines Teammitglieds verwaltet, verliert sofort den Zugriff. Solange die Funktion ausgeschaltet ist, kann niemand im Team einen neuen Zugriff genehmigen.',
  teamTurnOff: 'Ausschalten',
  teamManagedEmpty: 'Kein Konto im Team wird von einem Agenten verwaltet.',
  teamManagedBy: 'verwaltet von {{name}}',
  teamStatusActive: 'Aktiv',
  teamStatusApproved: 'Genehmigt, nicht gestartet',
  teamAgentsDescription:
    'Ein Agent verwaltet ein Konto, und sein eigenes Konto kann nicht verwaltet werden, es sei denn, Sie erlauben ihm mehrere Konten.',
  teamAgentMultiple: 'Mehrere Konten verwalten',
  teamAgentMultipleDescription:
    '{{name}} darf mehrere Konten verwalten und selbst verwaltet werden.',
  teamAgentManages: {
    one: 'Verwaltet {{count}} Konto',
    other: 'Verwaltet {{count}} Konten',
  },
  teamAgentManagedBy: {
    one: 'Von {{count}} Agenten verwaltet',
    other: 'Von {{count}} Agenten verwaltet',
  },
  teamAgentSaveFailed:
    'Die Einstellung des Agenten konnte nicht geändert werden',
} satisfies NonNullable<PartialDictionary['accountManager']>;
