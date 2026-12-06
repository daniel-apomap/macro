export default {
  pageDescription:
    'Ein Bot ist ein Konto, mit dem Ihr Programm Nachrichten in Kanälen liest und sendet. Erstellen Sie einen Bot, fügen Sie ihn zu Kanälen hinzu und steuern Sie ihn mit seinem Token über das Macro SDK.',
  loadingChannels: 'Kanäle werden geladen…',
  noChannels: 'Noch in keinem Kanal',
  inChannel: 'In {{name}}',
  inChannels: { one: 'In {{count}} Kanal', other: 'In {{count}} Kanälen' },
  createBot: 'Bot erstellen',
  yourBots: 'Ihre Bots',
  yourBotsDescription:
    'Verwalten Sie Ihre Bots, deren Kanäle und Zugriffstoken.',
  firstBot: 'Erstellen Sie Ihren ersten Bot',
  firstBotDescription:
    'Geben Sie Ihrem Programm einen Namen und ein Profil in Macro. Beim Erstellen des Bots wird ein Token erzeugt.',
  backToBots: 'Zurück zu Bots',
  createTitle: 'Bot erstellen',
  profile: 'Profil',
  profileDescription: 'So erscheint der Bot in Kanälen und Erwähnungen.',
  channels: 'Kanäle',
  selectChannels:
    'Wählen Sie, auf welche Kanäle Ihr Programm als dieser Bot zugreifen darf.',
  addToChannels: 'Zu Kanälen hinzufügen',
  optional: 'optional',
  channelWebhookSetup:
    'Jeder ausgewählte Kanal erhält eine eigene Webhook-URL. Sie können die Kanäle später ändern.',
  ownership: 'Eigentümer',
  ownershipDescription:
    'Standardmäßig gehört der Bot Ihnen. Aktivieren Sie „Erwähnbar“, damit er dem Team gehört.',
  mentionable: 'Erwähnbar',
  mentionableDescription:
    'Teammitglieder können diesen Bot in Kanälen finden und mit @ erwähnen.',
  teamAdminsOnly:
    'Nur Teamadministratoren und Teameigentümer können Team-Bots erstellen.',
  joinTeam:
    'Treten Sie einem Team bei oder erstellen Sie eines, um einen Team-Bot zu erstellen.',
  createFailed: 'Bot konnte nicht erstellt werden',
  assignFailed: {
    one: '{{count}} Kanal konnte nicht zugewiesen werden',
    other: '{{count}} Kanäle konnten nicht zugewiesen werden',
  },
  tokenAfterCreation: 'Nach dem Erstellen erhalten Sie ein Bot-Token.',
  creatingBot: 'Bot wird erstellt…',
  creatingDescription: 'Profil, Kanäle und Token werden eingerichtet.',
  unnamedChannel: 'Unbenannter Kanal',
  channelChangesFailed: {
    one: '{{count}} Kanaländerung konnte nicht gespeichert werden',
    other: '{{count}} Kanaländerungen konnten nicht gespeichert werden',
  },
  updated: 'Bot aktualisiert',
  updateFailed: 'Bot konnte nicht aktualisiert werden',
  deleted: 'Bot gelöscht',
  deleteFailed: 'Bot konnte nicht gelöscht werden',
  message: 'Nachricht senden',
  updateProfile:
    'Ändern Sie, wie der Bot in Kanälen und Erwähnungen erscheint.',
  updateChannels: 'Wählen Sie alle Kanäle, in denen dieser Bot posten darf.',
  channelWebhookDescription:
    'Jeder zugewiesene Kanal hat eine eigene Webhook-URL.',
  created: 'Bot erstellt',
  copyNow:
    'Kopieren Sie jetzt die Zugangsdaten. Das Token wird nur einmal angezeigt.',
  channelWebhook: 'Webhook-URL für {{name}}',
  pasteWebhook: 'In GitHub oder einem anderen Webhook-Dienst einfügen',
  firstTokenFailed:
    'Der Bot wurde erstellt, aber das erste Token konnte nicht erzeugt werden. Wählen Sie in den Bot-Einstellungen „Neues Token“, um es erneut zu versuchen.',
  noToken: 'Es wurde kein Token erzeugt.',
  botToken: 'Bot-Token',
  botTokenHelp:
    'Verwenden Sie das Token mit dem Macro SDK oder senden Sie es für Webhooks als x-macro-channel-bot-token.',
  exampleRequest: 'Beispielanfrage',
  copyAndRun: 'Kopieren und ausführen',
  inviteToGetWebhook:
    'Laden Sie den Bot in einen Kanal ein, um die Webhook-URL zu erhalten. Das obige Token bleibt gültig.',
  done: 'Fertig',
  deleteNamed: '„{{name}}“ löschen?',
  deleteTitle: 'Bot löschen?',
  deleteDescription:
    'Der Bot wird aus allen Kanälen entfernt und seine Webhook-URLs werden deaktiviert. Das lässt sich nicht rückgängig machen.',
  deleting: 'Wird gelöscht…',
  deleteBot: 'Bot löschen',
  saving: 'Wird gespeichert…',
  saveChanges: 'Änderungen speichern',
  advanced: 'Erweitert',
  agent: 'Agent',
  agentDescription:
    'Machen Sie diesen Bot in der Modellauswahl verfügbar und lassen Sie ihn auf Erwähnungen antworten.',
  enableAgent: 'KI-Agent aktivieren',
  enableAgentDescription:
    'Verwenden Sie einen Chat-Agenten oder verbinden Sie Ihren eigenen Computer, um Anfragen zu bearbeiten.',
  agentSetupGuide: 'Agent verbinden? Anleitung öffnen',
  uploadAvatar: 'Profilbild hochladen',
  changeAvatar: 'Profilbild ändern',
  botAvatar: 'Bot-Profilbild',
  avatarHint: 'Optional · quadratische Bilder eignen sich am besten',
  uploading: 'Wird hochgeladen…',
  upload: 'Hochladen',
  uploadFailed: 'Profilbild konnte nicht hochgeladen werden',
  name: 'Name',
  nameExample: 'Release-Bot',
  nameRequired: 'Geben Sie einen Bot-Namen ein.',
  nameTooLong: 'Der Bot-Name darf höchstens 128 Zeichen lang sein.',
  handle: 'Name für Erwähnungen',
  handleRequired: 'Geben Sie einen Namen für Erwähnungen ein.',
  handleTooLong:
    'Der Name für Erwähnungen darf höchstens 64 Zeichen lang sein.',
  handleInvalid:
    'Verwenden Sie nur Kleinbuchstaben, Zahlen, Bindestriche oder Unterstriche.',
  description: 'Beschreibung',
  descriptionExample:
    'Postet Updates zu Releases und den Bereitstellungsstatus',
  descriptionTooLong: 'Die Beschreibung darf höchstens 500 Zeichen lang sein.',
  searchChannels: 'Kanäle suchen…',
  removeChannel: '„{{name}}“ entfernen',
  noAvailableChannels: 'Keine Kanäle verfügbar',
  webhooks: 'Webhooks',
  webhooksDescription:
    'Kopieren Sie eine Kanal-URL oder erstellen Sie ein weiteres Token.',
  newToken: 'Neues Token',
  addForWebhook:
    'Fügen Sie den Bot einem Kanal hinzu, um eine Webhook-URL zu erhalten.',
  webhookUrl: 'Webhook-URL',
  copyFailed: '„{{label}}“ konnte nicht kopiert werden',
  copyCredential: '„{{label}}“ kopieren',
  tokenFailed: 'Token konnte nicht erstellt werden',
  mintDescription:
    'Erstellen Sie ein Token zur Authentifizierung des Bots. Es ist nur sichtbar, solange diese Karte geöffnet ist. In den Bot-Einstellungen können Sie jederzeit ein neues Token erstellen.',
  mintHelp:
    'Nur sichtbar, solange diese Karte geöffnet ist. Sie können jederzeit ein neues Token erstellen.',
  creating: 'Wird erstellt…',
  createToken: 'Token erstellen',
  bearerToken: 'Bearer-Token',
  newWebhookToken: 'Neues Webhook-Token',
  webhookToken: 'Webhook-Token',
  once: 'Wird nur einmal angezeigt',
  tokenLabel: 'Token-Bezeichnung',
  tokenLabelHelp:
    'Wählen Sie eine Bezeichnung, die den Einsatzort des Tokens beschreibt.',
  storeToken:
    'Bewahren Sie dieses Token sicher auf, bevor Sie das Fenster schließen.',
};
