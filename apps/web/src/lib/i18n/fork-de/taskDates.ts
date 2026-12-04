import type { PartialDictionary } from '../dictionary';

export default {
  start: 'Start',
  due: 'Fälligkeit',
  setStartDate: 'Startdatum festlegen…',
  setDueDate: 'Fälligkeitsdatum festlegen…',
  setStartTime: 'Startzeit festlegen…',
  setDueTime: 'Fälligkeitszeit festlegen…',
  startDates: 'Startdaten',
  dueDates: 'Fälligkeitsdaten',
  startTimes: 'Startzeiten',
  dueTimes: 'Fälligkeitszeiten',
  pickDate: 'Datum auswählen…',
  addTime: 'Uhrzeit hinzufügen',
  changeDay: 'Tag ändern',
  removeTime: 'Uhrzeit entfernen',
  clearDate: 'Datum entfernen',
  noDatesMatch: 'Keine passenden Datumsangaben für „{{query}}“',
} satisfies NonNullable<PartialDictionary['taskDates']>;
