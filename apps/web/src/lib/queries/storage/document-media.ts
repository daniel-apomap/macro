import { staticFileClient } from '@service-static-files/client';

/** The file upload requires an edit grant to the document that owns the media. */
export async function uploadWorkspaceDocumentMedia(
  documentId: string,
  file: File
) {
  return await staticFileClient.uploadDocumentMedia(documentId, file);
}
