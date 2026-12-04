import type { PartialDictionary } from '../dictionary';

export default {
  createLabel: 'Label erstellen',
  renameLabel: 'Label umbenennen',
  rename: 'Umbenennen',
  sharedScopeDescription: 'Alle in Ihrem Team können diese Labels sehen.',
  personalScopeDescription: 'Nur Sie können diese Labels sehen.',
} satisfies NonNullable<PartialDictionary['channelLabels']>;
