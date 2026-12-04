import type { PartialDictionary } from '../dictionary';

export default {
  tabFeatures: 'Funktionen',
  tabAiModels: 'KI-Modelle',
  tabAccountManagers: 'Account-Manager',
  inviteAgents: 'Agenten einladen',
  teamActions: 'Teamaktionen',
} satisfies NonNullable<PartialDictionary['settingsNav']>;
