import type { PartialDictionary } from '../dictionary';

export default {
  revoked: 'Zugriff bei {{name}} widerrufen.',
  notRevocable:
    'Macro hat die Verbindung entfernt. Falls {{name}} den Zugriff noch aufführt, widerrufen Sie ihn in den Einstellungen von {{name}}.',
  failed:
    'Macro hat die Verbindung entfernt, aber {{name}} hat den Widerruf nicht bestätigt. Widerrufen Sie den Zugriff in den Einstellungen von {{name}} oder stellen Sie die Verbindung später erneut her und trennen Sie sie wieder.',
} satisfies NonNullable<PartialDictionary['connectorRemoval']>;
