import { analytics } from '@app/lib/analytics';
import { fireAndForget } from '@core/util/fireAndForget';
import { contentHash } from '@core/util/hash';
import { cacheSessionGeneration } from '@graphql-cache/session-generation';
import { invalidateUserQuota } from '@queries/auth';
import { setPreviewOnCreate } from '@queries/preview/preview';
import { refetchSoupEntity } from '@queries/soup/cache';
import { storageServiceClient } from '@service-storage/client';

async function createDocument(
  documentName: string,
  projectId: string | undefined
): Promise<string | undefined> {
  // The self-hosted gateway allows only the dedicated creation route.
  if (import.meta.env.MODE === 'selfhost') {
    const created = await storageServiceClient.createSelfhostSpreadsheet({
      documentName,
      projectId,
    });
    return created.isOk() ? created.value.documentId : undefined;
  }
  const created = await storageServiceClient.createSpreadsheetDocument({
    documentName,
    projectId,
    sha: await contentHash(new Uint8Array()),
  });
  return created.isOk() ? created.value.metadata.documentId : undefined;
}

export async function createSpreadsheetDocument(args?: {
  title?: string;
  projectId?: string;
  source?: string;
}): Promise<string | undefined> {
  const generation = cacheSessionGeneration.capture();
  const title = args?.title ?? 'Untitled spreadsheet';
  const documentId = await createDocument(title, args?.projectId);
  fireAndForget(invalidateUserQuota(), 'create-spreadsheet-document');
  if (!documentId) return;

  setPreviewOnCreate({
    generation,
    itemId: documentId,
    itemType: 'document',
    name: title,
    fileType: 'spreadsheet',
  });
  refetchSoupEntity(documentId, 'document', {
    ownTouch: true,
    refreshGraphql: true,
  });
  analytics.track('create_entity', {
    entityType: 'spreadsheet',
    entityId: documentId,
    projectId: args?.projectId,
    source: args?.source,
  });
  return documentId;
}
