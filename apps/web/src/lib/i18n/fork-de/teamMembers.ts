import type { PartialDictionary } from '../dictionary';

export default {
  owner: 'Inhaber',
  admin: 'Admin',
  member: 'Mitglied',
  you: '(Sie)',
  planAtRenewal: '{{plan}} ab Verlängerung',
  settingsFor: 'Einstellungen für {{name}}',
  plan: 'Tarif',
  usagePremium: 'Standard-KI-Kontingent',
  usageBusiness: '3-faches KI-Kontingent',
  usageMax: '10-faches KI-Kontingent',
  keepPlan: '{{plan}} beibehalten',
  role: 'Rolle',
  roleLockedOwner: 'Die Rolle des Teaminhabers kann nicht geändert werden',
  roleLockedNotOwner: 'Nur der Teaminhaber kann Rollen ändern',
  remove: 'Aus dem Team entfernen',
  removeLockedOwner: 'Der Teaminhaber kann nicht entfernt werden',
  removeLockedSelf: 'Sie können sich nicht selbst entfernen',
} satisfies NonNullable<PartialDictionary['teamMembers']>;
