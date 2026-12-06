import type { PartialDictionary } from '../dictionary';

export default {
  save: 'Speichern',
  name: 'Name',
  nameDescription:
    'Der Teamname erscheint in Einladungen und in der Abrechnung.',
  nameLocked: 'Nur der Teaminhaber kann den Teamnamen ändern.',
  namePlaceholder: 'Teamnamen eingeben',
  nameRequired: 'Ein Teamname ist erforderlich',
  nameTooLong: 'Der Teamname ist zu lang',
  teamName: 'Teamname',
  exampleName: 'Mein Team',
  slug: 'Teamkürzel',
  slugDescription:
    'Kürzel in Aufgabenreferenzen wie ENG-42 (GitHub, Branchnamen).',
  slugLocked: 'Nur der Teaminhaber kann das Teamkürzel ändern.',
  slugPlaceholder: 'Teamkürzel eingeben',
  slugPreview: 'Wird als {{slug}} gespeichert',
  slugCharacters:
    'Das Teamkürzel darf nur ASCII-Buchstaben, Leerzeichen, Bindestriche und Unterstriche enthalten',
  slugEmpty: 'Das Teamkürzel darf nicht leer sein',
  slugTooLong: {
    one: 'Das Teamkürzel darf höchstens {{count}} Zeichen lang sein',
    other: 'Das Teamkürzel darf höchstens {{count}} Zeichen lang sein',
  },
  autolink: 'GitHub-Autolink',
  autolinkDescription:
    'Verwenden Sie {{prefix}} in GitHub als Präfix für Referenzen und fügen Sie die Ziel-URL ein.',
  copyTargetUrl: 'Ziel-URL kopieren',
  autolinkCopied: 'GitHub-Autolink-URL kopiert',
  autolinkCopyFailed: 'GitHub-Autolink-URL konnte nicht kopiert werden',
  defaultLinkSharing: 'Standard-Linkfreigabe',
  defaultLinkSharingDescription:
    'Legt den Linkzugriff für neu freigegebene Elemente fest. Bei „Keine“ ist die Linkfreigabe zunächst aus.',
  defaultLinkSharingScope: 'Standardzugriff per Link',
  deleteTeam: 'Team löschen',
  deleteDescription:
    'Möchten Sie {{name}} wirklich löschen? Das lässt sich nicht rückgängig machen. Alle Teammitglieder verlieren den Zugriff.',
  deleteTypeConfirmation: 'Geben Sie „{{phrase}}“ zur Bestätigung ein.',
  createTeam: 'Team erstellen',
  noTeam: 'Noch kein Team',
  noTeamDescription:
    'Erstellen Sie ein Team, um mit anderen zusammenzuarbeiten und den Zugriff gemeinsam zu verwalten.',
} satisfies NonNullable<PartialDictionary['teamSettings']>;
