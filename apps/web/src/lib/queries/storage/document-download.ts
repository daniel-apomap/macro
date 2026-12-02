import type { DownloadSource } from '@core/util/createFileDownload';
import { catchToResult, thrownResultErrorHasCode } from '@core/util/result';
import { sleep } from '@core/util/sleep';
import { downloadExportedDocument } from '@service-storage/util/downloadExportedDocument';
import { formatDocumentName } from '@service-storage/util/filename';
import { ResultAsync } from 'neverthrow';
import { getFileDocumentBlob, loadFileDocumentData } from './file-document';

const OFFICE_MIME = {
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
} as const;

// Storage answers 409 while a newly uploaded Word document's parts are still
// being extracted; the Word editor waits as long for its first open.
const EXPORT_PROCESSING_WAIT_MS = 30_000;
const EXPORT_PROCESSING_RETRY_MS = 1_000;

async function downloadExportedDocx(documentId: string, signal: AbortSignal) {
  const deadline = Date.now() + EXPORT_PROCESSING_WAIT_MS;
  for (;;) {
    const bytes = await ResultAsync.fromPromise(
      downloadExportedDocument({ documentId }),
      (error) => error
    );
    if (bytes.isOk()) return bytes.value;
    const processing = thrownResultErrorHasCode(bytes.error, 'CONFLICT');
    if (!processing || Date.now() >= deadline) throw bytes.error;
    await sleep(EXPORT_PROCESSING_RETRY_MS);
    signal.throwIfAborted();
  }
}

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
    load: ({ signal }) =>
      catchToResult(async () => {
        const bytes =
          fileType === 'docx'
            ? await downloadExportedDocx(documentId, signal)
            : await downloadExportedDocument({ documentId });
        return {
          blob: new Blob([bytes.slice().buffer], {
            type: OFFICE_MIME[fileType],
          }),
        };
      }),
  };
}
