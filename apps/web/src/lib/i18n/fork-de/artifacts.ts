import type { PartialDictionary } from '../dictionary';

export default {
  frameTitle: 'Artefaktseite',
  loading: 'Artefakt wird geladen…',
  loadFailed: 'Dieses Artefakt konnte nicht angezeigt werden.',
  unavailable: 'Artefakte sind noch nicht verfügbar.',
  version: 'Version {{number}}',
  currentVersion: 'Version {{number}} (aktuell)',
  versions: 'Versionen',
  versionPublished: 'Version {{number}} · {{date}}',
  scene: 'Szene',
  mainScene: 'Hauptseite',
  olderVersion: 'Sie sehen Version {{number}}, nicht die aktuelle.',
  showCurrent: 'Aktuelle anzeigen',
  restore: 'Diese Version wiederherstellen',
  restoreFailed: 'Diese Version konnte nicht wiederhergestellt werden.',
  restored: 'Version {{number}} wiederhergestellt',
} satisfies NonNullable<PartialDictionary['artifacts']>;
