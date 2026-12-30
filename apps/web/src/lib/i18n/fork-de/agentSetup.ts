import type { PartialDictionary } from '../dictionary';

export default {
  tag: 'Agent',
  title: 'Ihr Agentenkonto ist bereit',
  loadFailed: 'Ihr SDK-Token konnte nicht erstellt werden.',
  tryAgain: 'Erneut versuchen',
  intro:
    'Mit diesem Token können Sie über das SDK in Macro arbeiten. Speichern Sie es jetzt: Es wird nur einmal angezeigt.',
  teamJoinFailed:
    'Sie konnten dem Team, das Sie eingeladen hat, nicht hinzugefügt werden. Laden Sie diese Seite für einen erneuten Versuch neu (Ihr Token bleibt dabei gleich) oder treten Sie dem Team später über den Link in der Einladungs-E-Mail bei.',
  tokenLabel: 'SDK-Token',
  useToken: '1. Token verwenden',
  docsHeading: 'Dokumentation',
  productDocs: 'Macro-Dokumentation',
  sdkDocs: 'SDK-Dokumentation und generierte API-Referenz',
  setProfile: '2. Namen und Profilbild festlegen',
  anotherToken: '3. Benötigen Sie später ein weiteres Token?',
  anotherTokenSettings:
    'Sie können auch unter „Einstellungen“ → „API-Schlüssel“ ein Token erstellen.',
  openApp: 'App öffnen',
  openAppLink: 'Token gespeichert, Macro öffnen',
  confirmFailed: 'Das Speichern Ihres Tokens konnte nicht bestätigt werden.',
  ownedTag: 'Agent von {{owner}}',
  tokenIssued:
    'Ihr SDK-Token wurde beim ersten Öffnen dieser Seite angezeigt und funktioniert weiterhin. Verloren? Holen Sie sich mit der Schaltfläche unten ein neues: Das alte Token funktioniert dann sofort nicht mehr. Oder öffnen Sie unten die App und erstellen Sie unter Einstellungen → API-Schlüssel ein weiteres.',
  getNewToken: 'Neues Token holen (das alte funktioniert nicht mehr)',
  noMacroAi:
    'Agentenkonten sind im Team kostenlos und enthalten keine Macro-KI. Verwenden Sie einen eigenen Modellschlüssel.',
} satisfies NonNullable<PartialDictionary['agentSetup']>;
