import type { PartialDictionary } from '../dictionary';

export default {
  emailTeam: 'E-Mail an das Team',
  email: 'E-Mail',
  addTask: 'Aufgabe hinzufügen',
  task: 'Aufgabe',
  sharing: 'Freigabe',
  share: 'Teilen',
  shareTooltip: 'An einen Kanal oder als Direktnachricht senden',
  sharedWith: 'Geteilt mit',
  sharedWithTeam: 'Alle in Ihrem Team, die das CRM nutzen können',
  shareSendsCompany:
    'Beim Teilen wird dieses Unternehmen als Anhang an einen Kanal oder eine Person gesendet. Wer es öffnen kann, ändert sich dadurch nicht.',
  shareSendsContact:
    'Beim Teilen wird diese Person als Anhang an einen Kanal oder eine Person gesendet. Wer sie öffnen kann, ändert sich dadurch nicht.',
  recentEmails: 'Neueste E-Mails',
  emailsArchivedContact: 'Ausgeblendet, solange diese Person archiviert ist.',
  emailsArchivedCompany:
    'Ausgeblendet, solange dieses Unternehmen archiviert ist.',
  viewAll: 'Alle anzeigen',
  noContactsToEmail:
    'Fügen Sie eine Person hinzu, um dem Team eine E-Mail zu senden',
  noEmailAddress: 'Fügen Sie zuerst eine E-Mail-Adresse hinzu',
} satisfies NonNullable<PartialDictionary['crmRecord']>;
