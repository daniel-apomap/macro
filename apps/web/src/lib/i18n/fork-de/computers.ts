import type { PartialDictionary } from '../dictionary';

export default {
  needsAttention: 'Handlungsbedarf: Wenden Sie sich an den Support',
  purchased: 'Computer gekauft. Er wird jetzt bereitgestellt.',
  purchaseConfirming:
    'Ihre Zahlung wird bestätigt. Danach beginnt die Einrichtung.',
  purchaseFailed:
    'Der Computer konnte nicht gekauft werden. Versuchen Sie es erneut.',
  powerOnFailed: 'Der Computer konnte nicht eingeschaltet werden.',
  powerOffFailed: 'Der Computer konnte nicht ausgeschaltet werden.',
  cancelFailed: 'Der Computer konnte nicht gekündigt werden.',
  keepFailed: 'Die Kündigung konnte nicht rückgängig gemacht werden.',
  restoreFailed:
    'Der Computer konnte nicht wiederhergestellt werden. Versuchen Sie es erneut.',
  releaseFailed:
    'Der Computer konnte nicht freigegeben werden. Versuchen Sie es erneut.',
  title: 'Macro-Computer',
  loadFailed:
    'Die Computer Ihres Teams konnten nicht geladen werden. Laden Sie diese Seite neu.',
  getComputer: 'Macro-Computer kaufen',
  continue: 'Weiter',
  included: 'Inklusive',
  cancelOn: 'Die Kündigung von „{{name}}“ wird am {{date}} wirksam.',
  cancelAtPeriodEnd:
    'Die Kündigung von „{{name}}“ wird am Ende dieses Abrechnungszeitraums wirksam.',
  keeping: '„{{name}}“ wird behalten.',
  restored: '„{{name}}“ wurde wiederhergestellt',
  released: '„{{name}}“ wurde freigegeben',
  billingHint:
    'Computer werden über Ihr Teamabonnement abgerechnet. Sie verwalten sie unter „Einstellungen“ → „Rechner“.',
  cancels: 'Kündigung zum {{date}}',
  keptUntil: 'Wird bis {{date}} aufbewahrt',
  pastDue: 'Zahlung überfällig',
  claudeCreditsFailed:
    'Der Wechsel zu Macro-Guthaben ist fehlgeschlagen. Versuchen Sie es erneut.',
  claudeSignIn: 'Mit Claude anmelden',
  claudeInvalidCode:
    'Claude hat den Code nicht akzeptiert. Fordern Sie einen neuen Link an und melden Sie sich erneut an.',
  claudeSignInExpired:
    'Dieser Link ist abgelaufen. Fordern Sie einen neuen Link an, um sich erneut anzumelden.',
  claudeTryAgain: 'Erneut versuchen',
  openClaudeSignIn: 'claude.ai öffnen',
  claudeSignInTitle: 'Mit Claude anmelden',
  claudeSignInDescription:
    'Nutzen Sie auf diesem Computer Ihr Claude-Pro- oder Claude-Max-Abonnement statt Macro-Guthaben.',
  claudeStepOpen: 'Melden Sie sich auf claude.ai an',
  claudeStepPaste: 'Fügen Sie den von Claude angezeigten Code ein',
  claudeCodePlaceholder: 'Code einfügen',
  openClaudeAgain: 'Erneut öffnen',
  claudeNewLink: 'Neuen Link anfordern',
  claudeMalformedCode:
    'Der Code scheint unvollständig zu sein. Kopieren Sie ihn erneut von claude.ai.',
  claudeUnreachable:
    'Der Computer ist gerade nicht erreichbar. Versuchen Sie es gleich noch einmal.',
  claudeBusy:
    'Der Computer ist ausgelastet. Versuchen Sie es gleich noch einmal.',
  claudeTimedOut:
    'Der Computer hat nicht rechtzeitig geantwortet. Senden Sie den Code erneut.',
  claudeFailed: 'Bei der Anmeldung ist ein Fehler aufgetreten.',
  claudeStepDone: 'erledigt',
  claudeFailedAfterClose:
    'Die Claude-Anmeldung wurde nicht abgeschlossen. Öffnen Sie sie erneut, um es noch einmal zu versuchen.',
  claudeLinkFailed: 'Der Computer konnte keinen Anmeldelink bereitstellen.',
  claudeChecking: 'Claude prüft die Anmeldung. Das kann eine Minute dauern.',
  claudePreparingLink: 'Anmeldelink wird vorbereitet …',
  claudeSwitchTitle: 'Zu Macro-Guthaben wechseln?',
  claudeSwitchBody:
    'Dieser Computer meldet sich bei Claude ab und nutzt das Macro-Guthaben Ihres Teams.',
  claudeKeepCredits: 'Weiter Macro-Guthaben nutzen',
  claudeSwitchToCredits: 'Zu Macro-Guthaben wechseln',
  claudeUseCreditsInstead: 'Stattdessen Macro-Guthaben nutzen',
  claudeCodeLabel: 'Fügen Sie den Code ein, den Claude angezeigt hat',
  completeSignIn: 'Anmeldung abschließen',
  claudeSignedIn: 'Mit Claude angemeldet',
  claudeNotSignedIn: 'Claude: nicht angemeldet',
  claudeSharedAccount:
    'Alle, die diesen Computer verwenden, können diese Anmeldung nutzen. Sie können den Zugriff jederzeit in den Einstellungen auf claude.ai widerrufen.',
  claudeCredits: 'Claude: Macro-Guthaben',
  buying: 'Kauf läuft',
  standard: 'Standard',
  large: 'Groß',
  xl: 'XL',
  stepCreating: 'Computer wird erstellt',
  stepBooting: 'Computer startet',
  stepConnecting: 'Verbindung zu Macro wird hergestellt',
  ready: 'Bereit',
  settingUp: 'Wird eingerichtet',
  waitingForCapacity: 'Wartet auf freie Kapazität auf dem Host',
  waitingForCapacityHint:
    'Schalten Sie einen anderen Computer auf diesem Host aus oder geben Sie ihn frei, um Kapazität zu schaffen',
  starting: 'Startet …',
  unhealthy: 'Antwortet nicht',
  unhealthyHint:
    'Der Computer ist wieder verfügbar, sobald er sich verbindet. Andernfalls startet Macro ihn neu',
  stopping: 'Wird ausgeschaltet',
  stopped: 'Ausgeschaltet',
  failed: 'Fehlgeschlagen',
  failedBecause: 'Einrichtung fehlgeschlagen: {{reason}}',
  failedHint:
    'Macro prüft den Fehler. Wenden Sie sich an den Support, wenn das Problem bestehen bleibt.',
  retry: 'Erneut versuchen',
  retrying: 'Erneuter Versuch läuft …',
  retryFailed:
    'Der erneute Versuch ist fehlgeschlagen. Versuchen Sie es noch einmal.',
  releasedStatus: 'Freigegeben',
  offerSpecs: '{{cpus}} vCPU · {{memory}} GB · {{disk}} GB',
  usageCpu: 'CPU',
  usageMemoryName: 'Arbeitsspeicher',
  usagePercent: '{{percent}} %',
  usageMemory: '{{used}} von {{total}} GB',
  usageIdle: 'Leerlauf',
  usageMeasuring: '–',
  usageCpuChart: 'CPU-Auslastung der letzten 24 Stunden',
  usageMemoryChart:
    'Arbeitsspeicherverbrauch der letzten 24 Stunden, ohne den mit dem Systemabbild geteilten Speicher',
  usageMemoryHint:
    'Arbeitsspeicher, den nur dieser Computer nutzt. Mit dem Systemabbild geteilter Speicher zählt nicht mit.',
  computerSpecs: '{{size}} · {{cpus}} vCPU · {{memory}} GB · {{disk}} GB',
  priceMonthly: '{{amount}}/Monat',
  priceYearly: '{{amount}}/Jahr',
  priceInterval: '{{amount}}/{{interval}}',
  setupProgress: '{{step}} ({{position}} von {{total}})',
  more: 'Weitere Aktionen für „{{name}}“',
  finishSetup: 'Einrichtung abschließen',
  turnOff: 'Ausschalten',
  turnOn: 'Einschalten',
  turnOffTitle: '„{{name}}“ ausschalten?',
  turnOffBody:
    'Die Agenten auf diesem Computer halten an, bis er wieder eingeschaltet wird. Der Datenträger und seine Inhalte bleiben erhalten. Die Abrechnung läuft weiter.',
  switchToCredits: 'Zu Macro-Guthaben wechseln',
  switchToCreditsTitle: '„{{name}}“ auf Macro-Guthaben umstellen?',
  switchToCreditsBody:
    'Claude Code meldet sich auf diesem Computer bei Claude ab und nutzt das Macro-Guthaben Ihres Teams. Das gilt für alle im Team, die den Computer nutzen.',
  switchToAccountTitle: '„{{name}}“ mit Claude anmelden?',
  switchToAccountBody:
    'Claude Code nutzt auf diesem Computer statt Macro-Guthaben das Claude-Konto, mit dem Sie sich anmelden. Das gilt für alle im Team, die den Computer nutzen.',
  continueToSignIn: 'Weiter',
  cancelAtEnd: 'Zum Periodenende kündigen',
  undoCancel: 'Kündigung zurücknehmen',
  restore: 'Wiederherstellen',
  restoreTitle: '„{{name}}“ wiederherstellen?',
  restoreBody:
    'Der Computer wird wieder über Ihr Teamabonnement abgerechnet. Der anteilige Betrag für den Rest des Abrechnungszeitraums wird jetzt fällig. Der Computer bleibt ausgeschaltet, sein Datenträger bleibt erhalten.',
  restoreBodyComped:
    'Der Computer bleibt kostenlos inbegriffen. Er bleibt ausgeschaltet, sein Datenträger bleibt erhalten.',
  releaseNow: 'Jetzt freigeben',
  releaseDeletesAgents: {
    one: '{{count}} Agent auf diesem Computer wird gelöscht',
    other: '{{count}} Agenten auf diesem Computer werden gelöscht',
  },
  getComputerAction: 'Computer kaufen',
  defaultComputerName: 'Agent-Box von {{name}}',
  defaultComputerNameFallback: 'Agent-Box',
  defaultAgentName: 'Agent von {{name}}',
  defaultAgentNameFallback: 'Agent',
  name: 'Name',
  sizeTitle: 'Macro-Computer kaufen',
  buy: 'Kaufen',
  buyReadyHeadsUp:
    'Der Computer ist in wenigen Sekunden bereit und erscheint in der Liste der Computer Ihres Teams.',
  gettingIt: 'Computer wird gekauft …',
  tryAgainPriced: 'Erneut versuchen · {{price}}',
  updateCard: 'Karte aktualisieren',
  declined:
    'Ihre Karte wurde abgelehnt. Es wurde nichts berechnet oder eingerichtet. Aktualisieren Sie Ihre Karte oder versuchen Sie es erneut, wenn Ihre Bank die Zahlung freigegeben hat.',
  declinedCaption:
    'Bei einem erneuten Versuch wird die hinterlegte Karte erneut belastet. Größe und Name bleiben erhalten.',
  noRoom:
    'Für einen Computer der Größe {{size}} ist derzeit kein Platz. Es wurde nichts berechnet. Wählen Sie eine andere Größe.',
  buyHeadsUp:
    'Als Nächstes benennen Sie Ihren Agenten und melden sich bei Claude (Pro oder Max) an. Halten Sie claude.ai bereit.',
  stepBuy: 'Computer kaufen',
  stepConfigureAgent: 'Agent konfigurieren',
  stepBringAi: 'KI verbinden',
  stepCreateAgent: 'Agent erstellen',
  stepBuyShort: 'Kauf',
  stepConfigureAgentShort: 'Agent',
  stepBringAiShort: 'Ihre KI',
  stepCreateAgentShort: 'Erstellen',
  loadingSizes: 'Computergrößen werden geladen',
  noSizes: 'Derzeit sind keine Computergrößen verfügbar.',
  noSizesReason:
    'Auf den Hosts von Macro ist kein Platz für einen neuen Computer. Versuchen Sie es später erneut.',
  setupProgressLabel: 'Einrichtungsfortschritt',
  stageBilling: 'Abrechnung wird aktualisiert …',
  stageSignIn: 'Bei Claude anmelden',
  stageBillingDone: 'Abrechnung aktualisiert',
  stepCreatingDone: 'Computer erstellt',
  stepBootingDone: 'Computer gestartet',
  stepConnectingDone: 'Mit Macro verbunden',
  stageSignInDone: 'Bei Claude angemeldet',
  stageSkipped: '{{stage}} · übersprungen',
  skippedStep: 'übersprungen',
  creditsStep: 'Macro-Guthaben',
  signInWaitsForRetry:
    'Die Einrichtung wurde vor dem Start des Computers unterbrochen. Die Anmeldung ist noch nicht möglich. Starten Sie die Einrichtung oben erneut. Dieser Schritt wird fortgesetzt, sobald der Computer verbunden ist.',
  signInUnlocksLater:
    'Der Anmeldelink kommt vom Computer. Sobald er verbunden ist, steht dieser Schritt zur Verfügung.',
  preparingSignIn: 'Anmeldung wird vorbereitet …',
  preparingSignInStatus: 'Anmeldung wird vorbereitet … {{stage}} · {{elapsed}}',
  computerStarting: 'Computer startet',
  setupFailedReason:
    'Der Computer konnte nicht eingerichtet werden. Sie können die Einrichtung ohne Aufpreis wiederholen. Wenden Sie sich an den Support, wenn sie erneut fehlschlägt.',
  setupFailedDetails:
    'Sie können die Einrichtung ohne Aufpreis wiederholen. Wenden Sie sich an den Support, wenn sie erneut fehlschlägt.',
  failedBilling: 'Abrechnung konnte nicht aktualisiert werden',
  failedCreating: 'Computer konnte nicht erstellt werden',
  failedBooting: 'Computer konnte nicht gestartet werden',
  failedConnecting: 'Computer konnte nicht mit Macro verbunden werden',
  failedSetup: 'Computer konnte nicht eingerichtet werden',
  failedWithReason: '{{headline}}: {{reason}}',
  progressLine: '{{stage}} · {{elapsed}}',
  showSetupProgress: 'Einrichtungsfortschritt anzeigen',
  setupFailureDetails: 'Details',
  retrySetup: 'Einrichtung wiederholen',
  setupFailedTitle: 'Einrichtung fehlgeschlagen',
  signInSkipped: 'Nicht erforderlich: Der Agent nutzt Macro-Guthaben.',
  buyAfterSizesLoad:
    'Der Kauf ist möglich, sobald die verfügbaren Größen geladen sind.',
  setupContinuesInBackground:
    'Sie können dieses Fenster schließen. Die Einrichtung läuft weiter. Den Fortschritt sehen Sie beim Computer in der Liste.',
  signInWaitingBody:
    'Ihr Computer startet noch. Er stellt den Anmeldelink bereit, sobald er verbunden ist. Öffnen Sie dann claude.ai, melden Sie sich an und fügen Sie den Code hier ein.',
  setupSteps: 'Einrichtungsschritte',
  signInToClaude: 'Bei Claude anmelden',
  signInTabTitle: '● Code von Claude einfügen | Macro',
  setupAgentTitle: 'Richten Sie einen Agenten auf dem Computer ein',
  agentName: 'Agentenname',
  claudeChoice: 'Wie soll der Agent Claude nutzen?',
  claudeOwnChoice: 'Ihr Claude-Konto',
  claudeOwnChoiceHint:
    'Melden Sie sich mit Claude Pro oder Max an. Alle im Team nutzen auf diesem Computer dieses Konto.',
  claudeCreditsChoice: 'Macro-Guthaben',
  claudeCreditsChoiceHint:
    'Nutzt den API-Schlüssel von Macro und das Guthaben Ihres Teams.',
  setupDoneTitle: '„{{agent}}“ ist bereit',
  setupReadyBody:
    'Der Agent läuft auf „{{computer}}“. Senden Sie zum Einstieg eine Nachricht.',
  setupReadyBodyForAgent:
    'Der Agent läuft auf „{{computer}}“. Nutzen Sie den Computer für den Agenten, den Sie gerade bearbeiten.',
  settingUpAgentTitle: '„{{agent}}“ wird eingerichtet',
  settingUpAgentBody: 'Das dauert einige Sekunden.',
  settingUpAgent: 'Wird eingerichtet …',
  finishFailedTitle: 'Einrichtung von „{{agent}}“ nicht abgeschlossen',
  finishFailedBody:
    '„{{computer}}“ läuft, aber die Einrichtung wurde nicht abgeschlossen. Versuchen Sie es erneut, um sie abzuschließen.',
  chatWithAgent: 'Mit „{{agent}}“ chatten',
  addAnotherAgent: 'Weiteren Agenten hinzufügen',
  setupReadyNotice:
    'Ihr Computer ist bereit: Verbinden Sie Ihre KI und schließen Sie die Einrichtung ab',
  setupReadyNoticeBody:
    '„{{computer}}“ läuft. Verbinden Sie Ihre KI und erstellen Sie dann einen Agenten auf dem Computer.',
  setupFailedNotice: '„{{computer}}“ konnte nicht eingerichtet werden',
  useForThisAgent: 'Für diesen Agenten verwenden',
  done: 'Erledigt',
  fromPrice: 'Ab {{price}}',
  fromPriceLower: 'ab {{price}}',
  getComputerValue: 'Ein gehosteter Computer für die Agenten Ihres Teams.',
  getComputerValueShort: 'Gehostet und immer eingeschaltet',
  factAlwaysOn: 'Immer eingeschaltet, ohne Ruhezustand',
  factClaudePlans: 'Nutzt Ihr Claude-Abonnement oder Macro-Guthaben',
  getComputerLine:
    'Ein vollwertiger Computer mit Ihrem Claude-Abonnement und einem einsatzbereiten Macro-Agenten',
  trialBlocked:
    'Sobald Ihr Testzeitraum endet und Ihr Team ein kostenpflichtiges Abonnement hat, können Sie Computer hinzufügen.',
  noPaidPlan:
    'Computer erfordern ein kostenpflichtiges Macro-Abonnement. Ihr Team hat noch keines.',
  rolloutDisabled: 'Computer sind für dieses Konto noch nicht verfügbar.',
  errorForbidden:
    'Sie können diesen Computer nicht ändern. Wenden Sie sich an einen Teaminhaber oder Administrator.',
  trialBillingAction: 'Zur Abrechnung',
  errorPurchaseConflict:
    'Diese Größe ist gerade nicht mehr verfügbar oder ein früherer Kaufversuch wird noch bestätigt.',
  errorPaymentFailed: 'Die Zahlungsmethode Ihres Teams wurde abgelehnt.',
  errorNotPurchasable:
    'Mit dem Abonnement Ihres Teams können Sie keinen Computer hinzufügen. Prüfen Sie die Abrechnung oder wenden Sie sich an den Support.',
  errorComputersUnavailable:
    'Computer sind derzeit nicht verfügbar. Versuchen Sie es später erneut.',
  offersFailed:
    'Die Computergrößen konnten nicht geladen werden. Versuchen Sie es erneut.',
  offersTimedOut:
    'Das Laden der Computergrößen hat zu lange gedauert. Versuchen Sie es erneut.',
  errorBillingProvider:
    'Der Abrechnungsdienst von Macro hat nicht geantwortet. Versuchen Sie es gleich noch einmal.',
  errorTimedOut:
    'Macro hat nicht rechtzeitig geantwortet. Versuchen Sie es erneut.',
  errorNetwork:
    'Macro ist nicht erreichbar. Prüfen Sie Ihre Verbindung und versuchen Sie es erneut.',
  errorSalesUnavailable:
    'Computer können derzeit nicht gekauft werden. Versuchen Sie es später erneut.',
  errorNotRestorable:
    'Dieser Computer kann nicht mehr wiederhergestellt werden.',
  errorNameMismatch:
    'Der eingegebene Name stimmt nicht mit diesem Computer überein.',
  sizeLegend: 'Computergröße',
  readyInMinutes: 'in wenigen Minuten bereit',
  runAgentsTitle: 'Coding-Agenten auf einem Macro-Computer ausführen',
  newComputer: 'Neuer Macro-Computer',
  onComputer: 'Auf einem Macro-Computer',
  onComputerHint:
    'Ein Cloud-Computer, den Macro für Ihr Team betreibt. Claude Code ist sofort einsatzbereit.',
  computerKind: 'Macro-Computer',
  modelsWhenOn:
    'Die Modelle werden geladen, sobald der Computer eingeschaltet ist.',
} satisfies NonNullable<PartialDictionary['computers']>;
