import type { PartialDictionary } from '../dictionary';

export default {
  newTag: 'Neuer Tag',
  noTagsYet: 'Noch keine Tags',
  readReceipts: 'Lesebestätigungen',
  grouping: 'Gruppierung',
  parentTask: 'Übergeordnete Aufgabe',
  listProperties: 'Listenoptionen',
  listPropertiesDisplay: 'Anzeige',
  columnsShown: {
    one: '{{count}} angezeigt',
    other: '{{count}} angezeigt',
  },
  builtInColumns: 'Integriert',
  customColumns: 'Eigene',
  subtaskDepth: 'Tiefe der Unteraufgaben',
  subtaskDepthLevels: {
    one: '{{count}} Ebene',
    other: '{{count}} Ebenen',
  },
  subtaskDepthAll: 'Alle Ebenen',
  resetLayout: 'Layout zurücksetzen',
  columnMenu: 'Optionen für {{label}}',
  searchColumns: 'Spalten suchen',
} satisfies NonNullable<PartialDictionary['viewMenus']>;
