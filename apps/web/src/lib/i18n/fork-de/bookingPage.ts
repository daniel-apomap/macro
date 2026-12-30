import type { PartialDictionary } from '../dictionary';

export default {
  noTimesInMonth: 'Keine Termine im {{month}}.',
  goToMonth: 'Zu {{month}} wechseln',
} satisfies NonNullable<PartialDictionary['bookingPage']>;
