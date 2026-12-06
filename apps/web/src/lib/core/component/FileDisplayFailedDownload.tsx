import { createFileDownload } from '@core/util/createFileDownload';
import { queryReadyGate } from '@queries/gate';
import {
  exportedOfficeDownloadSource,
  storedDocumentDownloadSource,
} from '@queries/storage/document-download';
import { useDocumentMetadataQuery } from '@queries/storage/document-metadata';
import { Show } from 'solid-js';
import { FileDownloadButton } from './FileDownload';

/**
 * Downloads a file its viewer couldn't display as Drive's row menu does: a
 * Word document rebuilt from its stored parts, since its stored file may be a
 * PDF conversion, and any other file as stored.
 */
export function FileDisplayFailedDownload(props: { documentId: string }) {
  const metadata = useDocumentMetadataQuery(() => props.documentId);
  const download = createFileDownload(() => {
    if (!queryReadyGate(metadata)) return undefined;
    return metadata.data.fileType === 'docx'
      ? exportedOfficeDownloadSource(
          props.documentId,
          metadata.data.documentName,
          'docx'
        )
      : storedDocumentDownloadSource(props.documentId);
  });
  return (
    <Show when={queryReadyGate(metadata)}>
      <FileDownloadButton download={download} />
    </Show>
  );
}
