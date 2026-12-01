import { toast } from '@core/component/Toast/Toast';
import { downloadFile } from '@filesystem/download';
import { downloadExportedDocument } from '@service-storage/util/downloadExportedDocument';
import { formatDocumentName } from '@service-storage/util/filename';
import type { PDFDocumentProxy } from 'pdfjs-dist/types/src/display/api';
import { exportPdf } from '../websocket/export';
import { doPrint } from './printUtil';

type PdfFileActionAuth = {
  isAuthenticated: boolean;
  openLogin: () => void;
};

function requireAuth(auth: PdfFileActionAuth) {
  if (auth.isAuthenticated) return true;
  auth.openLogin();
  return false;
}

async function pdfBytes(proxy: PDFDocumentProxy) {
  const data = (await proxy.getData()) as Uint8Array<ArrayBuffer>;
  return new Blob([data], { type: 'application/pdf' });
}

export async function printPdfDocument(
  auth: PdfFileActionAuth & { documentProxy: PDFDocumentProxy | undefined }
) {
  if (!requireAuth(auth)) return;
  const proxy = auth.documentProxy;
  if (!proxy) return;
  return doPrint(await pdfBytes(proxy));
}

export async function downloadPdfDocument(
  auth: PdfFileActionAuth & {
    documentProxy: PDFDocumentProxy | undefined;
    hasModifications: boolean;
    hasComments: boolean;
    documentId: string;
    fileName: string;
  }
) {
  if (!requireAuth(auth)) return;

  const proxy = auth.documentProxy;
  if (!proxy) return toast.failure('Unable to download file');

  const blob = await pdfBytes(proxy);
  const fileNameWithExtension = `${auth.fileName}.pdf`;

  // No need to export if there are no modifications.
  // Comments live outside the modification data, so they are handled separately.
  if (!auth.hasModifications && !auth.hasComments) {
    await downloadFile(blob, fileNameWithExtension);
    return;
  }

  let exportFile: Blob;
  try {
    exportFile = await exportPdf({
      documentId: auth.documentId,
      fileName: auth.fileName,
    });
  } catch (error) {
    // Fall back to the unmodified bytes rather than downloading nothing.
    console.error('Unable to export PDF modifications', error);
    exportFile = blob;
  }
  await downloadFile(exportFile, fileNameWithExtension);
}

export async function downloadOfficeDocument(
  auth: PdfFileActionAuth & {
    documentId: string;
    fileName: string;
    fileType: 'docx' | 'pptx';
  }
) {
  if (!requireAuth(auth)) return;

  try {
    const bytes = await downloadExportedDocument({
      documentId: auth.documentId,
    });
    const { saved } = await downloadFile(
      new Blob([bytes.slice().buffer]),
      formatDocumentName(auth.fileName, auth.fileType, {
        caseInsensitiveSuffix: true,
      })
    );
    if (saved) toast.success('File downloaded successfully');
  } catch (error) {
    console.error('Download failed:', error);
    toast.failure('Failed to download file');
  }
}
