import type { PartialDictionary } from '../dictionary';

export default {
  external: 'Extern',
  forYou: 'Für Sie',
  openInNewTab: 'In neuem Tab öffnen',
  unreadNotifications: {
    one: '{{count}} ungelesene Benachrichtigung',
    other: '{{count}} ungelesene Benachrichtigungen',
  },
  manyUnreadNotifications: {
    one: 'Mehr als {{count}} ungelesene Benachrichtigung',
    other: 'Mehr als {{count}} ungelesene Benachrichtigungen',
  },
  returnToCall: 'Zum Anruf zurückkehren',
  help: 'Hilfe',
  helpMessage: 'Nachricht an den Support',
  helpCall: 'Gesprächstermin buchen',
  helpEmail: 'E-Mail an {{email}} schreiben',
  updateDesktopFailedTitle:
    'Das Update der Desktop-App konnte nicht installiert werden',
  updateNativeFailedDownloadingDescription:
    'Macro verwendet weiterhin die bisherige Version. Das Update wird erneut heruntergeladen. Danach können Sie die Installation erneut versuchen.',
  updateNativeFailedDescription:
    'Macro verwendet weiterhin die bisherige Version. Starten Sie Macro neu, um die Installation erneut zu versuchen.',
  updateDownloading: 'Wird heruntergeladen…',
  updateTryAgain: 'Erneut versuchen',
  updateApplied:
    'Die Seite wurde neu geladen, um die neueste Version von Macro zu starten.',
} satisfies NonNullable<PartialDictionary['nav']>;
