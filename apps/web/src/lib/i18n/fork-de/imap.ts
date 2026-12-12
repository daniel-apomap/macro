import type { PartialDictionary } from '../dictionary';

export default {
  incomingShort: 'Posteingang',
  outgoingShort: 'Postausgang',
  yourName: 'Ihr Name',
  yourNameHint: 'Für Empfänger sichtbar',
  addressHint:
    'Geben Sie die Adresse des zu verbindenden Postfachs ein. Macro ermittelt die Mailserver.',
  mailServers: 'Mailserver',
  continue: 'Weiter',
  senderName: 'Absendername',
  senderNamePlaceholder: 'Ihr Name',
  mailboxSettings: 'Postfacheinstellungen',
  mailboxSettingsFor: 'Postfacheinstellungen für {{email}}',
  serversSummary: 'Eingehend {{incoming}} · Ausgehend {{outgoing}}',
  alwaysSynced: 'Immer synchronisiert',
  assignedRole: 'Rolle: {{role}}',
  inboxConnected: 'Postfach verbunden',
  inboxReconnected: 'Postfach erneut verbunden',
  mailboxBusy: 'Das Postfach ist ausgelastet. Versuchen Sie es erneut.',
  messageTooLarge:
    'Diese Nachricht ist zu groß, um sie in Macro zu öffnen (über 25 MB).',
  useAppPassword: 'Stattdessen ein App-Passwort verwenden',
  googlePermissions:
    'Lassen Sie den E-Mail-Zugriff auf der Berechtigungsseite von Google aktiviert.',
  personRequired:
    'Melden Sie sich mit Ihrem eigenen Konto an, um dieses Postfach zu verbinden.',
  addressUnverified:
    'Verbinden Sie eine bestätigte Adresse, die mit Ihrem Macro-Konto verknüpft ist.',
  providerConflict:
    'Für diese Adresse besteht bereits eine Postfachverbindung.',
  connectionChanged:
    'Dieses Postfach wurde während des Verbindens geändert. Schließen Sie dieses Fenster und öffnen Sie es erneut.',
  disabled: 'Neue IMAP-Verbindungen sind vorübergehend nicht verfügbar.',
  credentialsRejected:
    'Die Anmeldung wurde abgelehnt. Prüfen Sie Ihren Benutzernamen und Ihr App-Passwort.',
  dnsUnavailable:
    'Der Mailserver wurde nicht gefunden. Prüfen Sie den Servernamen und versuchen Sie es erneut.',
  tcpUnavailable:
    'Der Mailserver ist nicht erreichbar. Prüfen Sie den Port und versuchen Sie es erneut.',
  tlsUnavailable:
    'Es konnte keine sichere Verbindung hergestellt werden. Prüfen Sie den Servernamen und die TLS-Einstellungen.',
  timedOut:
    'Der Mailserver hat zu lange nicht geantwortet. Versuchen Sie es in einigen Minuten erneut.',
  invalidSettings:
    'Prüfen Sie Servernamen, Ports und Benutzernamen und versuchen Sie es dann erneut.',
  throttled:
    'Zu viele Versuche. Warten Sie einige Minuten, bevor Sie es erneut versuchen.',
  connectionUnavailable:
    'Die Verbindung konnte nicht überprüft werden. Prüfen Sie die Servereinstellungen und versuchen Sie es erneut.',
  incoming: 'Eingehende E-Mails (IMAP)',
  outgoing: 'Ausgehende E-Mails (SMTP)',
  reconnect: 'Postfach erneut verbinden',
  reconnectAction: 'Erneut verbinden',
  discovering: 'Servereinstellungen werden ermittelt…',
  connectInbox: 'Postfach verbinden',
  serverName: 'Servername',
  connection: 'Verbindung',
  username: 'Benutzername',
  emailAddress: 'E-Mail-Adresse',
  serverSettings: 'Servereinstellungen',
  appPasswordHelp: 'App-Passwort erstellen',
  password: 'Passwort oder App-Passwort',
  separatePassword: 'Separates Passwort für ausgehende E-Mails verwenden',
  outgoingPassword: 'Passwort für ausgehende E-Mails',
  tlsPort: '{{port}} (SSL/TLS)',
  startTlsPort: '{{port}} (STARTTLS)',
  continueWith: 'Weiter mit {{provider}}',
  noMailbox:
    '{{provider}} stellt kein Postfach bereit, mit dem sich Macro direkt verbinden kann.',
  roleInbox: 'Posteingang',
  roleSent: 'Gesendet',
  roleDrafts: 'Entwürfe',
  roleArchive: 'Archiv',
  roleTrash: 'Papierkorb',
  roleJunk: 'Junk',
  roleOther: 'Sonstige',
  automaticRole: 'Automatisch ({{role}})',
  readFailed: 'Die E-Mail-Einstellungen konnten nicht geladen werden.',
  settingsChanged:
    'Dieses Postfach wurde geändert. Prüfen Sie die aktuellen Einstellungen und speichern Sie erneut.',
  invalidFolders:
    'Wählen Sie für jede Rolle einen Ordner. Der Posteingang muss enthalten bleiben.',
  saveFailed:
    'Die E-Mail-Einstellungen konnten nicht gespeichert werden. Versuchen Sie es erneut.',
  loadingSettings: 'Einstellungen werden geladen…',
  folders: 'Ordner',
  foldersPending: 'Ordner erscheinen nach der ersten Synchronisierung.',
  outsideSync: 'Außerhalb der letzten Synchronisierung',
  serverDraftsNotSynced:
    'Entwürfe auf dem Server werden nicht mit Macro synchronisiert.',
  role: 'Rolle',
  syncFolder: 'Ordner synchronisieren',
  saveSettings: 'Einstellungen speichern',
  setupInstructions: 'Einrichtungsanleitung für {{provider}}',
  mailProvider: 'E-Mail-Anbieter',
  unsyncedFolders: {
    one: '{{count}} einbezogener Ordner lag außerhalb der letzten Synchronisierung. Macro synchronisiert bis zu 200 physische Ordner und priorisiert den Posteingang und zugewiesene Rollen.',
    other:
      '{{count}} einbezogene Ordner lagen außerhalb der letzten Synchronisierung. Macro synchronisiert bis zu 200 physische Ordner und priorisiert den Posteingang und zugewiesene Rollen.',
  },
  roleFor: 'Rolle für {{folder}}',
  syncNamedFolder: '{{folder}} synchronisieren',
} satisfies NonNullable<PartialDictionary['imap']>;
