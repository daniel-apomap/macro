import type { PartialDictionary } from '../dictionary';

export default {
  title: 'Automatisch archivieren',
  description:
    'Wenn Sie die Archivierung einer Sitzung aufheben, wird sie nie wieder automatisch archiviert.',
  pullRequestsMerge: 'Beim Zusammenführen der Pull Requests',
  pullRequestsMergeDescription:
    'Sobald alle verknüpften Pull Requests geschlossen sind und mindestens einer zusammengeführt wurde',
  sessionCloses: 'Beim Schließen der Computersitzung',
  sessionClosesDescription:
    'Sobald die Sitzung auf dem Computer absichtlich geschlossen wird, etwa durch Schließen des Herdr-Tabs',
  archived: 'Diese Sitzung ist archiviert',
  archivedWhenPullRequestsMerged:
    'Nach dem Zusammenführen der Pull Requests automatisch archiviert',
  archivedWhenSessionClosed:
    'Beim Schließen der Computersitzung automatisch archiviert',
  unarchiveToContinue:
    'Heben Sie die Archivierung auf, um die Sitzung umzubenennen oder Nachrichten zu senden.',
  unarchiving: 'Archivierung wird aufgehoben …',
} satisfies NonNullable<PartialDictionary['agentAutoArchive']>;
