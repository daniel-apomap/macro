import type { PartialDictionary } from '../dictionary';

export default {
  newContact: 'Neuer Kontakt',
  newNote: 'Neue Notiz',
  newCall: 'Neuer Anruf',
  entry: 'Eintrag',
  addExistingTasks: 'Vorhandene Aufgaben hinzufügen',
  addTasks: 'Aufgaben hinzufügen',
  searchTasks: 'Aufgaben suchen…',
  loadingTasks: 'Aufgaben werden geladen…',
  addTasksPartialFailure: {
    one: '{{count}} Aufgabe konnte nicht hinzugefügt werden. {{reason}}',
    other: '{{count}} Aufgaben konnten nicht hinzugefügt werden. {{reason}}',
  },
  addTasksFailed:
    'Aufgaben konnten nicht hinzugefügt werden. Versuchen Sie es erneut.',
  updateOffWifiTitle: 'Update verfügbar',
  updateOffWifiDescription:
    'Ein neues Update für Macro ist verfügbar. Im WLAN lädt Macro Updates automatisch herunter. Möchten Sie es jetzt herunterladen? Dabei können mobile Daten verbraucht werden.',
  updateNotNow: 'Nicht jetzt',
  updateDownload: 'Herunterladen',
  updateDownloadingTitle: 'Update wird heruntergeladen',
  updateStartingDownload: 'Download wird gestartet…',
  updateDownloadProgress: 'Wird heruntergeladen… {{progress}} %',
  updateInstallProgress: 'Wird installiert… {{progress}} %',
  updateHide: 'Ausblenden',
  updateReadyTitle: 'Update bereit',
  updateReadyDescription:
    'Starten Sie Macro neu, um die neue Version zu verwenden.',
  updateLater: 'Später',
  updateRestart: 'Neu starten',
  updateFailedTitle: 'Das Update konnte nicht heruntergeladen werden',
  updateFailedDescription:
    'Versuchen Sie es später erneut. Im WLAN lädt Macro Updates automatisch herunter.',
  updateOk: 'OK',
  comments: 'Kommentare',
} satisfies NonNullable<PartialDictionary['mobile']>;
