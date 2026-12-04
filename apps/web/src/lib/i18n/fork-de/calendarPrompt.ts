import type { PartialDictionary } from '../dictionary';

export default {
  enableTitle: 'Kalender aktivieren',
  enableContent:
    'Macro kann Ihren Kalender jetzt synchronisieren. Erteilen Sie dazu den Kalenderzugriff für {{email}}.',
  enableAction: 'Zugriff erlauben',
  stoppedTitle: 'Kalender wird nicht mehr synchronisiert',
  stoppedContent:
    'Verknüpfen Sie {{email}} erneut, um die Termine wieder in Macro zu sehen.',
  stoppedAction: 'Erneut verknüpfen',
  timeZoneTitle: 'Möchten Sie Ihre Zeitzone aktualisieren?',
  timeZoneContent:
    'Dieses Gerät verwendet die Zeitzone {{device}}. Für Ihre Agenten, Routinen und neuen Termine gilt {{current}}.',
  timeZoneAction: 'Zeitzone {{device}} verwenden',
  timeZoneSaveFailed: 'Ihre Zeitzone konnte nicht gespeichert werden',
} satisfies NonNullable<PartialDictionary['calendarPrompt']>;
