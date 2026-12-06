import type { PartialDictionary } from '../dictionary';

export default {
  viewScreen: 'Bildschirm ansehen',
  screen: 'Bildschirm',
  desktopTitle: 'Desktop von „{{name}}“',
  desktopTitleUnknown: 'Computer',
  screenTitle: 'Bildschirm von „{{name}}“',
  screenChipUnknown: 'Bildschirm eines Computers',

  statusConnecting: 'Verbindungsaufbau',
  statusLive: 'Live',
  statusReconnecting: 'Verbindung wird wiederhergestellt',
  statusWaking: 'Wird aufgeweckt',
  statusTurningOn: 'Wird eingeschaltet',
  statusAsleep: 'Im Ruhezustand',
  statusEnded: 'Beendet',
  youAreDriving: 'Sie steuern den Computer',
  youAreDrivingElsewhere: 'Sie steuern den Computer in einem anderen Tab',
  takeOverHere: 'Hier übernehmen',
  someoneIsDriving: '„{{name}}“ steuert den Computer',
  agentStillWorking: '„{{name}}“ ist nicht pausiert und arbeitet weiter',

  takeOver: 'Übernehmen',
  takeOverAgain: 'Erneut übernehmen',
  takeControlQuestion: 'Steuerung übernehmen?',
  takeControlDescription:
    '„{{name}}“ kann den Computer dann nicht mehr nutzen.',
  takeControl: 'Steuerung übernehmen',
  controlLostReconnecting:
    'Die Verbindung wurde unterbrochen, während Sie den Computer steuerten. Sie wird wiederhergestellt …',
  controlLostReleased:
    'Die Verbindung steht wieder. Sie steuern den Computer nicht mehr.',
  controlLostTakenBy:
    'Die Verbindung steht wieder. „{{name}}“ steuert jetzt den Computer.',
  controlLostLapsed:
    'Die Steuerung wurde beendet, weil Sie eine Weile nichts eingegeben haben.',
  controlTakenBy:
    'Sie steuern den Computer nicht mehr: „{{name}}“ hat übernommen.',
  controlLostAgentResumed:
    'Sie steuern den Computer nicht mehr: „{{name}}“ konnte nicht pausiert bleiben und hat die Steuerung zurückerhalten.',
  someoneElse: 'Jemand anderes',
  dismissControlLost: 'Hinweis schließen',
  takingOver: 'Steuerung wird übernommen …',
  handBack: 'Steuerung zurückgeben',
  holdEscToHandBack: 'Esc gedrückt halten, um die Steuerung zurückzugeben',
  holdEscToHandBackShort: 'Esc gedrückt halten',
  leaveKeyboardHint: 'Strg+Alt+Umschalt gibt die Tastatur frei',
  leaveKeyboardHintMac: 'ctrl+Wahltaste+Umschalt gibt die Tastatur frei',
  leaveKeyboardHintShort: 'Strg+Alt+Umschalt zum Freigeben',
  leaveKeyboardHintShortMac: 'ctrl+Wahltaste+Umschalt zum Freigeben',
  keyboardFor: 'Tastatur für den Desktop von „{{name}}“',
  stopWatching: 'Ansicht beenden',
  popOut: 'In separater Ansicht öffnen',
  close: 'Schließen',
  onlyManagersCanTakeOver: 'Nur Inhaber und Administratoren können übernehmen',

  handBackTitle: 'Steuerung an „{{name}}“ zurückgeben',
  handBackDescription:
    '„{{name}}“ erhält die Steuerung zurück und arbeitet weiter.',
  cancel: 'Abbrechen',

  connectingTitle: 'Verbindung zum Desktop von „{{name}}“ wird hergestellt',
  connectingHint: 'Dauert meist weniger als 3 Sekunden.',
  reconnectingTitle: 'Verbindung wird wiederhergestellt …',
  wakingTitle: 'Computer wird aufgeweckt …',
  turningOnTitle: 'Computer von „{{name}}“ wird eingeschaltet …',
  turningOnHint:
    'Das dauert meist etwa 20 Sekunden. Der Desktop erscheint, sobald der Computer bereit ist.',
  wakingHint:
    'Der Computer von „{{name}}“ war im Ruhezustand. Der Desktop erscheint, sobald der Computer bereit ist.',
  reconnectingHint:
    'Sie sehen das letzte Bild. „{{name}}“ arbeitet unterdessen weiter.',
  reconnectingHintNoPicture: '„{{name}}“ arbeitet unterdessen weiter.',
  rateLimitedTitle: 'Verbindungsversuche pausieren eine Minute lang',
  rateLimitedHint:
    'Zu viele Versuche in kurzer Zeit. „{{name}}“ arbeitet unterdessen weiter.',
  asleepTitle: 'Der Computer von „{{name}}“ ist im Ruhezustand',
  asleepHint: 'Das Einschalten dauert etwa 20 Sekunden.',
  turnOn: 'Einschalten',
  turnOnFailed:
    'Der Computer konnte nicht eingeschaltet werden. Versuchen Sie es erneut.',
  deniedTitle: 'Sie können den Bildschirm von „{{name}}“ nicht ansehen',
  deniedHint: 'Nur Mitglieder des Agententeams können den Bildschirm ansehen.',
  rolloutDisabledTitle: 'Computer sind für dieses Konto nicht aktiviert',
  endedStoppedTitle: 'Sie haben die Ansicht beendet',
  endedIdleTitle:
    'Die Ansicht wurde geschlossen, während dieser Tab ausgeblendet war',
  endedRevokedTitle: 'Sie haben keinen Zugriff mehr auf diesen Bildschirm',
  endedDeletedTitle: 'Dieser Computer wurde gelöscht',
  endedFailedTitle: 'Verbindung zum Bildschirm fehlgeschlagen',
  endedTooManyScreensTitle:
    'Zu viele offene Bildschirmansichten für diesen Computer',
  endedTooManyScreensHint:
    'Schließen Sie eine Ansicht und versuchen Sie es erneut.',
  endedRateLimitedTitle:
    'Verbindung konnte nicht wiederhergestellt werden: zu viele Versuche',
  endedRateLimitedHint:
    'Warten Sie eine Minute und versuchen Sie es dann erneut.',
  endedDidNotStartTitle:
    'Der Computer von „{{name}}“ ist nicht wieder verfügbar',
  viewAgain: 'Bildschirm erneut ansehen',
  tryAgain: 'Erneut versuchen',

  noticeDriverBusy: 'Jemand anderes steuert den Computer',
  noticeDriveNotAllowed:
    'Sie können zusehen. Nur Inhaber und Administratoren können übernehmen.',
  noticeInputFailed: 'Der Computer hat die Eingabe nicht angenommen',
  noticeSourceUnavailable:
    'Die Bildschirmansicht wurde geschlossen. Verbindung wird wiederhergestellt …',
  noticeTunnelFailed:
    'Der Bildschirm des Computers ist nicht erreichbar. Verbindung wird wiederhergestellt …',
  noticeTooManySockets:
    'Zu viele Bildschirmansichten für diesen Computer sind offen. Schließen Sie eine Ansicht und versuchen Sie es erneut.',
  noticeUnknown: 'Das hat nicht geklappt. Versuchen Sie es erneut.',
  noticePasteUnsupported:
    'Einfügen fehlgeschlagen: Die Zwischenablage des Computers unterstützt nur westeuropäische Zeichen. Geben Sie den Text direkt ein.',
  noticeTakeOverUnavailable:
    'Ihre Berechtigung zur Übernahme konnte nicht geprüft werden. Versuchen Sie es erneut.',
  noticeAgentNotPausable:
    'Der Agent auf diesem Computer konnte nicht pausiert werden. Sie können den Computer derzeit nicht übernehmen.',

  modeView: 'Ansicht',
  modeTouch: 'Touch',
  modeScroll: 'Scrollen',
  oneFingerGestures: 'Ein-Finger-Gesten',
  keys: 'Tasten',
  hideKeys: 'Tasten ausblenden',
  hintView: 'Mit einem Finger verschieben, mit zwei Fingern zoomen.',
  hintTouch:
    'Tippen entspricht einem Klick, Ziehen einer Ziehbewegung. Mit zwei Fingern zoomen Sie nur Ihre Ansicht.',
  hintScroll:
    'Wischen Sie, um auf der Seite von „{{name}}“ zu scrollen. Mit zwei Fingern zoomen Sie nur Ihre Ansicht.',
  zoomIn: 'Vergrößern',
  zoomOut: 'Verkleinern',
  fit: 'Einpassen',
  zoomPercent: '{{percent}} %',
  typeToSend: 'Text für „{{name}}“ eingeben',
  sendText: 'Senden',
  keyEscape: 'Esc',
  keyTab: 'Tab',
  keyControl: 'Strg',
  keyAlt: 'Alt',
  keyEnter: 'Enter',
  keyBackspace: 'Löschen',
  keyLeft: 'Links',
  keyUp: 'Oben',
  keyDown: 'Unten',
  keyRight: 'Rechts',
  listening: 'Hört zu',
  agentWaitsWhileYouDrive:
    'Sie steuern · {{name}} wartet darauf, den Computer zu nutzen',
  agentWaitsWhileYouDriveShort: 'Sie steuern',
  agentWaits: '{{name}} wartet darauf, den Computer zu nutzen',
} satisfies NonNullable<PartialDictionary['agentScreen']>;
