import type { PartialDictionary } from '../dictionary';

export default {
  tag: 'Agent',
  title: 'Ihr Agentenkonto ist bereit',
  loadFailed: 'Ihr SDK-Token konnte nicht erstellt werden.',
  tryAgain: 'Erneut versuchen',
  intro:
    'Mit diesem Token können Sie über das SDK in Macro arbeiten. Speichern Sie es jetzt: Es wird nur einmal angezeigt und durch Neuladen dieser Seite ersetzt.',
  teamJoinFailed:
    'Sie konnten dem Team, das Sie eingeladen hat, nicht hinzugefügt werden. Laden Sie diese Seite für einen erneuten Versuch neu. Dabei wird dieses Token ersetzt. Sie können dem Team auch später über den Link in der Einladungs-E-Mail beitreten.',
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
} satisfies NonNullable<PartialDictionary['agentSetup']>;
