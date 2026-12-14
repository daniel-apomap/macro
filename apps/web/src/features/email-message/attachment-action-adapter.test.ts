import { Blob as NodeBlob, File as NodeFile } from 'node:buffer';
import { createHash, webcrypto } from 'node:crypto';
import { authKeys } from '@queries/auth/keys';
import { queryClient } from '@queries/client';
import { ok } from 'neverthrow';
import { createRoot } from 'solid-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createEmailAttachmentOpener,
  downloadEmailAttachment,
} from './attachment-action-adapter';

const mocks = vi.hoisted(() => ({
  openWithSplit: vi.fn(),
  getDocument: vi.fn(),
  getDownloadUrl: vi.fn(),
  downloadFile: vi.fn(),
  preloadFileViewer: vi.fn(),
  prefetchDocumentFile: vi.fn(),
  discardPrefetchedDocumentFile: vi.fn(),
}));
vi.mock('@components/app/split-layout/layout', () => ({
  useSplitLayout: () => ({ openWithSplit: mocks.openWithSplit }),
}));
vi.mock('@queries/email/integration', () => ({
  getEmailAttachmentDocument: mocks.getDocument,
}));
vi.mock('@app/components/entity-detail/preload-file-viewer', () => ({
  preloadFileViewer: mocks.preloadFileViewer,
}));
vi.mock('@queries/storage/binary-document', () => ({
  prefetchDocumentFile: mocks.prefetchDocumentFile,
  discardPrefetchedDocumentFile: mocks.discardPrefetchedDocumentFile,
}));
vi.mock('@queries/email/attachment', () => ({
  getEmailAttachmentDownloadUrl: mocks.getDownloadUrl,
}));
vi.mock('@filesystem/download', () => ({ downloadFile: mocks.downloadFile }));

beforeEach(() => {
  mocks.getDocument.mockResolvedValue(
    ok({ attachment_id: 'pdf', document_id: 'document' })
  );
  mocks.preloadFileViewer.mockResolvedValue(undefined);
  mocks.openWithSplit.mockReturnValue({ status: 'opened' });
  mocks.getDownloadUrl.mockResolvedValue('https://files.example.com/signed');
  mocks.downloadFile.mockResolvedValue({ saved: true });
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response('BEGIN:VCALENDAR', { status: 200 }))
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const opener = () => createRoot(() => createEmailAttachmentOpener());

describe('self-hosted attachment opens', () => {
  const attachment = {
    db_id: 'mail-file',
    filename: 'Report.PDF',
    mime_type: 'application/octet-stream',
  };
  const url = `${location.origin}/email/selfhost/files/report?e=1&s=test`;
  const upload = `${location.origin}/dss/documents/copy/private-upload?ticket=test`;
  const reservation = {
    data: {
      documentMetadata: { documentId: 'copy', documentVersionId: 1 },
      fileType: 'pdf',
      contentType: 'application/pdf',
      presignedUrl: upload,
    },
  };
  const bytes = new Uint8Array([37, 80, 68, 70, 45, 0, 255]);

  beforeEach(() => {
    vi.stubEnv('MODE', 'selfhost');
    // jsdom's File lacks arrayBuffer(), which the Drive uploader hashes.
    vi.stubGlobal('Blob', NodeBlob);
    vi.stubGlobal('File', NodeFile);
    vi.stubGlobal('crypto', webcrypto);
    // The upload preprocessor initializes its image worker pool for all files.
    vi.stubGlobal('Worker', class {});
    queryClient.setQueryData(authKeys.userInfo.queryKey, {
      id: 'reader',
      authenticated: true,
    });
    mocks.getDownloadUrl.mockResolvedValue(url);
  });
  afterEach(() => {
    queryClient.clear();
    vi.unstubAllEnvs();
  });

  it('uploads the original bytes once and opens the ready Drive copy, never the mail id', async () => {
    const sent: Blob[] = [];
    const checksums: (string | null)[] = [];
    const reservations: unknown[] = [];
    const ready = Promise.withResolvers<Response>();
    const checking = Promise.withResolvers<void>();
    vi.stubGlobal(
      'fetch',
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const path = String(input);
        if (path === url) return new Response(bytes);
        if (path.endsWith('/documents') && typeof init?.body === 'string') {
          reservations.push(JSON.parse(init.body));
          return Response.json(reservation);
        }
        if (
          path === upload &&
          init?.method === 'PUT' &&
          init.body instanceof Blob
        ) {
          sent.push(init.body);
          checksums.push(
            new Headers(init.headers).get('x-amz-checksum-sha256')
          );
          return new Response(null, { status: 204 });
        }
        if (path.includes('/documents/copy/location_v3?')) {
          checking.resolve();
          return ready.promise;
        }
        throw new Error('Unexpected request');
      }
    );
    const open = opener();
    const opening = open(attachment);
    await Promise.race([checking.promise, opening]);
    expect(mocks.openWithSplit).not.toHaveBeenCalled();
    ready.resolve(Response.json({ content: { state: 'ready' } }));
    await opening;
    await open(attachment);

    const digest = createHash('sha256').update(bytes).digest();
    expect(reservations).toEqual([
      {
        documentName: 'Report.PDF',
        fileType: 'pdf',
        sha: digest.toString('hex'),
      },
    ]);
    expect(checksums).toEqual([digest.toString('base64')]);
    expect(sent).toHaveLength(1);
    expect(new Uint8Array(await sent[0].arrayBuffer())).toEqual(bytes);
    expect(mocks.getDocument).not.toHaveBeenCalled();
    expect(mocks.openWithSplit).toHaveBeenCalledTimes(2);
    expect(mocks.openWithSplit).toHaveBeenLastCalledWith(
      { type: 'pdf', id: 'copy' },
      { preferNewSplit: true }
    );
    mocks.getDownloadUrl.mockRejectedValueOnce(new Error('Forbidden'));
    await open(attachment);
    expect(mocks.openWithSplit).toHaveBeenCalledTimes(2);
  });

  it('cancels a failed private PUT and permits a fresh attempt', async () => {
    const open = opener();
    const request = vi.mocked(fetch);
    request
      .mockResolvedValueOnce(new Response(bytes))
      .mockResolvedValueOnce(Response.json(reservation))
      .mockResolvedValueOnce(new Response(null, { status: 403 }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(new Response(null, { status: 403 }));
    await open(attachment);
    expect(request).toHaveBeenLastCalledWith(new URL(upload), {
      method: 'DELETE',
    });
    await open(attachment);
    expect(request).toHaveBeenLastCalledWith(url, expect.anything());
    expect(mocks.openWithSplit).not.toHaveBeenCalled();
    expect(mocks.prefetchDocumentFile).not.toHaveBeenCalled();
  });

  it('refuses other origins and discards bytes received after switching users', async () => {
    const open = opener();
    mocks.getDownloadUrl.mockResolvedValueOnce(
      'https://other.invalid/email/selfhost/files/file'
    );
    await open(attachment);
    expect(fetch).not.toHaveBeenCalled();
    vi.mocked(fetch).mockImplementationOnce(async () => {
      queryClient.setQueryData(authKeys.userInfo.queryKey, {
        id: 'other',
        authenticated: true,
      });
      return new Response(bytes);
    });
    await open(attachment);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(mocks.openWithSplit).not.toHaveBeenCalled();
    expect(mocks.getDocument).not.toHaveBeenCalled();
  });

  it('downloads unsupported files without reserving a Drive copy', async () => {
    await opener()({ db_id: 'archive', filename: 'Backup.zip' });
    expect(mocks.downloadFile).toHaveBeenCalledWith(
      expect.any(Blob),
      'Backup.zip'
    );
    expect(mocks.openWithSplit).not.toHaveBeenCalled();
    expect(mocks.getDocument).not.toHaveBeenCalled();
  });
});

it('saves a calendar file without filing it into Drive', async () => {
  await opener()({
    db_id: 'ics',
    filename: 'Planning.ics',
    mime_type: 'text/calendar',
  });

  expect(mocks.getDocument).not.toHaveBeenCalled();
  expect(mocks.openWithSplit).not.toHaveBeenCalled();
  expect(mocks.getDownloadUrl).toHaveBeenCalledWith('ics');
  expect(mocks.downloadFile).toHaveBeenCalledWith(
    expect.any(Blob),
    'Planning.ics'
  );
});

it('opens a previewable file in its viewer', async () => {
  await opener()({
    db_id: 'pdf',
    filename: 'Agenda.pdf',
    mime_type: 'application/pdf',
  });

  expect(mocks.getDocument).toHaveBeenCalledWith('pdf');
  expect(mocks.openWithSplit).toHaveBeenCalledWith(
    { type: 'pdf', id: 'document' },
    { preferNewSplit: true }
  );
  expect(mocks.downloadFile).not.toHaveBeenCalled();
});

it('loads the viewer while the Drive copy is found and the file before the split opens', async () => {
  let copyFound!: (value: unknown) => void;
  mocks.getDocument.mockReturnValueOnce(
    new Promise((resolve) => {
      copyFound = resolve;
    })
  );

  const opening = opener()({
    db_id: 'pdf',
    filename: 'Agenda.pdf',
    mime_type: 'application/pdf',
  });
  expect(mocks.preloadFileViewer).toHaveBeenCalledWith('pdf');
  expect(mocks.openWithSplit).not.toHaveBeenCalled();

  copyFound(ok({ attachment_id: 'pdf', document_id: 'document' }));
  await opening;

  expect(mocks.prefetchDocumentFile).toHaveBeenCalledWith(
    'document',
    expect.anything()
  );
  expect(mocks.prefetchDocumentFile.mock.invocationCallOrder[0]).toBeLessThan(
    mocks.openWithSplit.mock.invocationCallOrder[0]
  );
  expect(mocks.openWithSplit).toHaveBeenCalledWith(
    { type: 'pdf', id: 'document' },
    { preferNewSplit: true }
  );
});

it('drops the prefetched file when its viewer is already open in a split', async () => {
  mocks.openWithSplit.mockReturnValueOnce({ status: 'reused' });

  await opener()({
    db_id: 'pdf',
    filename: 'Agenda.pdf',
    mime_type: 'application/pdf',
  });

  expect(mocks.discardPrefetchedDocumentFile).toHaveBeenCalledWith('document');
});

it('keeps the prefetched file for a viewer that opens', async () => {
  await opener()({
    db_id: 'pdf',
    filename: 'Agenda.pdf',
    mime_type: 'application/pdf',
  });

  expect(mocks.discardPrefetchedDocumentFile).not.toHaveBeenCalled();
});

it('keeps opening other files from their Drive copy, which previews workbooks', async () => {
  await opener()({
    db_id: 'xlsx',
    filename: 'Budget.xlsx',
    mime_type:
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });

  expect(mocks.getDocument).toHaveBeenCalledWith('xlsx');
  expect(mocks.openWithSplit).toHaveBeenCalledWith(
    { type: 'unknown', id: 'document' },
    { preferNewSplit: true }
  );
  expect(mocks.prefetchDocumentFile).not.toHaveBeenCalled();
  expect(mocks.downloadFile).not.toHaveBeenCalled();
});

it('downloads an attachment under its original name and type', async () => {
  await downloadEmailAttachment({
    db_id: 'pdf',
    filename: 'Agenda.pdf',
    mime_type: 'application/pdf',
  });

  expect(mocks.getDownloadUrl).toHaveBeenCalledWith('pdf');
  expect(fetch).toHaveBeenCalledWith(
    'https://files.example.com/signed',
    expect.anything()
  );
  const [file, name] = mocks.downloadFile.mock.calls[0];
  expect(name).toBe('Agenda.pdf');
  expect(file.type).toBe('application/pdf');
  expect(mocks.getDocument).not.toHaveBeenCalled();
});
