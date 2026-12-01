import type { DownloadSource } from '@core/util/createFileDownload';
import { catchToResult } from '@core/util/result';
import { downloadExportedDocument } from '@service-storage/util/downloadExportedDocument';
import { formatDocumentName } from '@service-storage/util/filename';
import { getFileDocumentBlob, loadFileDocumentData } from './file-document';

const OFFICE_MIME = {
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
} as const;

/**
 * An uploaded document's latest stored file under its own name and
 * extension, fetched without opening its viewer.
 */
export function storedDocumentDownloadSource(
  documentId: string
): DownloadSource {
  return {
    id: documentId,
    name: 'download',
    load: (options) =>
      catchToResult(async () => {
        const { documentMetadata } = await loadFileDocumentData(
          documentId,
          options
        );
        options.signal.throwIfAborted();
        return {
          blob: await getFileDocumentBlob(
            {
              documentId,
              documentVersionId: documentMetadata.documentVersionId,
            },
            options
          ),
          name: formatDocumentName(
            documentMetadata.documentName || 'download',
            documentMetadata.fileType,
            { caseInsensitiveSuffix: true }
          ),
        };
      }),
  };
}

/**
 * The exported Office original, not the PDF rendition returned by location_v3.
 */
export function exportedOfficeDownloadSource(
  documentId: string,
  documentName: string,
  fileType: 'docx' | 'pptx'
): DownloadSource {
  return {
    id: documentId,
    name: formatDocumentName(documentName || 'Document', fileType, {
      caseInsensitiveSuffix: true,
    }),
    load: () =>
      catchToResult(async () => {
        const bytes = await downloadExportedDocument({ documentId });
        return {
          blob: new Blob([bytes.slice().buffer], {
            type: OFFICE_MIME[fileType],
          }),
        };
      }),
  };
}
