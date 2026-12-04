import type { PartialDictionary } from '../dictionary';

export default {
  displayOptions: 'Anzeigeoptionen',
  displayOptionsDescription:
    'Passen Sie die Darstellung Ihrer E-Mail-Liste an.',
  behavior: 'Verhalten',
  markReadOnOpen: 'Beim Öffnen als gelesen markieren',
  rowStyle: 'Zeilendarstellung',
  minimalist: 'Minimalistisch',
  classic: 'Klassisch',
  rowStyleDescription:
    'Die klassische Ansicht trennt Zeilen durch Linien, zeigt ungelesene E-Mails in Fettschrift und blendet das Auswahlkästchen immer ein.',
  previewUnreadSender: 'Avery Stone',
  previewUnreadSubject: 'Vertragsänderungen für Freitag',
  previewUnreadSnippet:
    'Hier sind die besprochenen Änderungen farblich markiert.',
  previewReadSender: 'Casey Moore',
  previewReadSubject: 'Notizen vom Teamtreffen',
  previewReadSnippet:
    'Vielen Dank an alle. Hier sind unsere Beschlüsse im Überblick.',
} satisfies NonNullable<PartialDictionary['settingsEmail']>;
