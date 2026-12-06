import { t } from '@app/lib/i18n';
import { DRIVE_TABS, type DriveFolder, type DriveLocation } from './types';

export function driveLocationLabel(
  location: DriveLocation,
  folders: readonly DriveFolder[] = []
): string {
  if (location.kind === 'folder') {
    return (
      folders.find((folder) => folder.id === location.id)?.name ??
      t('nav.drive')
    );
  }
  return (
    DRIVE_TABS.find((tab) => tab.id === location.tab)?.label ??
    t('searchResults.myFiles')
  );
}

/** Where Drive's New menu creates items: the open folder, else the root. */
export function driveCreateDestinationLabel(
  projectId: string | undefined,
  folders: readonly DriveFolder[] = []
): string {
  if (!projectId) return 'Drive';
  return folders.find((folder) => folder.id === projectId)?.name ?? 'Folder';
}
