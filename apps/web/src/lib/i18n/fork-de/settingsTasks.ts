import type { PartialDictionary } from '../dictionary';

export default {
  statuses: 'Aufgabenstatus',
  yours: 'Eigene',
  teamLocked: 'Nur Team-Admins können diese Status bearbeiten',
  categoryBacklog: 'Backlog',
  categoryUnstarted: 'Nicht begonnen',
  categoryStarted: 'Begonnen',
  categoryCompleted: 'Abgeschlossen',
  categoryCanceled: 'Abgebrochen',
  category: 'Kategorie',
  addStatus: 'Status zu „{{category}}“ hinzufügen',
  name: 'Name',
  rename: '{{name}} umbenennen',
  color: 'Farbe von {{name}}',
  categoryColor: 'Farbe der Kategorie',
  reorder:
    '{{name}} verschieben. Ziehen oder Pfeiltasten nach oben und unten verwenden.',
  deleteStatus: 'Status löschen',
  deleteNamed: '{{name}} löschen',
  statusLimit: 'Höchstens 50 eigene Status',
  categoryNeedsStatus: 'Diese Kategorie braucht einen Status',
  categoryKept: 'Ein gespeicherter Status behält seine Kategorie',
  unsaved: 'Nicht gespeicherte Änderung',
  editStatus: '{{name}} bearbeiten',
  save: 'Speichern',
  cancel: 'Abbrechen',
  invalid:
    'Geben Sie jedem Status einen Namen, der in dieser Liste nur einmal vorkommt.',
  statusSaveFailed: 'Ihre Aufgabenstatus konnten nicht gespeichert werden.',
  statusConflict:
    'Ein Status mit diesem Namen existiert bereits, vielleicht im Archiv, oder die Liste wurde anderswo geändert. Prüfen Sie die Liste und speichern Sie erneut.',
  statusesLoadFailed: 'Die Aufgabenstatus konnten nicht geladen werden.',
  leaveTitle: 'Änderungen an den Aufgabenstatus speichern?',
  leaveBody:
    'Ihre Aufgabenstatus enthalten nicht gespeicherte Änderungen. Speichern oder verwerfen Sie sie, bevor Sie die Seite verlassen.',
  keepEditing: 'Weiter bearbeiten',
  discard: 'Verwerfen',
} satisfies NonNullable<PartialDictionary['settingsTasks']>;
