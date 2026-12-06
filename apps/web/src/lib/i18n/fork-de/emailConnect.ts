import type { PartialDictionary } from '../dictionary';

export default {
  chooseProvider:
    'Wählen Sie den Anbieter des Postfachs, das Sie verbinden möchten.',
  googleOrMicrosoftDescription:
    'Verbinden Sie Gmail, Outlook.com oder ein einzelnes Microsoft-365-Konto.',
  googleDescription: 'Verbinden Sie ein Gmail- oder Google-Workspace-Konto.',
  providerPermissions:
    'Gmail und Outlook verbinden E-Mail und Kalender gemeinsam. Lassen Sie auf der Seite des Anbieters die E-Mail-Berechtigungen ausgewählt.',
  loadingProviders: 'E-Mail-Anbieter werden geladen…',
  loadProvidersFailed:
    'E-Mail-Anbieter konnten nicht geladen werden. Versuchen Sie es erneut.',
  gmail: 'Gmail',
  outlook: 'Outlook / Microsoft 365',
  otherProvider: 'Andere E-Mail (IMAP / SMTP)',
  connectSuggestedAddress: '{{email}} verbinden',
  connectYourEmail: 'E-Mail verbinden',
  suggestedInboxDescription:
    'Nachrichten aus diesem Postfach in Macro lesen und beantworten.',
  connectInboxDescription:
    'Holen Sie Ihr Postfach in Macro, um Wichtiges von Unwichtigem zu trennen, schneller zu antworten und Agenten mit Ihren E-Mails arbeiten zu lassen.',
  differentAccount: 'Anderes Konto verwenden',
  syncingInbox: 'Ihr Postfach wird synchronisiert',
  syncingInboxDescription:
    'Ihre vorhandenen E-Mails erscheinen hier, während sie synchronisiert werden. Sie können Macro währenddessen weiter nutzen.',
  connectEmail: 'E-Mail verbinden',
  connectCalendar: 'Kalender verbinden',
  retry: 'Erneut versuchen',
  credentialsUnreadableTitle: 'Postfach erneut verbinden',
  credentialsUnreadableDetails:
    'Macro kann das gespeicherte Passwort dieses Postfachs nicht lesen. Verbinden Sie es erneut, um fortzufahren.',
  mailboxIssueTitle:
    'Die Postfachsynchronisierung erfordert Ihre Aufmerksamkeit',
  mailboxIssueDetails:
    'Macro versucht es weiterhin. Wenn das Problem bestehen bleibt, verbinden Sie das Postfach erneut.',
  credentialsUnreadableAskOwner:
    'Macro kann das gespeicherte Passwort dieses Postfachs nicht lesen. Bitten Sie den Inhaber des Postfachs, es erneut zu verbinden.',
  mailboxIssueAskOwner:
    'Macro versucht es weiterhin. Wenn das Problem bestehen bleibt, bitten Sie den Inhaber des Postfachs, es erneut zu verbinden.',
  reconnect: 'Erneut verbinden',
  beta: 'Beta',
} satisfies NonNullable<PartialDictionary['emailConnect']>;
