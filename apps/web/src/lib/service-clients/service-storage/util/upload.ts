import { analytics } from '@app/lib/analytics';
import { t } from '@app/lib/i18n';
import type { FileTypeString, MimeType } from '@core/block';
import {
  getFolderZipSha256,
  getPickedFolder,
  type PickedFolder,
} from '@core/client/zipWorkerClient';
import { toast } from '@core/component/Toast/Toast';
import {
  trackUpload,
  type UploadProgressHandle,
} from '@core/component/UploadProgress/uploadProgress';
import { blockAcceptedMimetypeToFileExtension } from '@core/constant/allBlocks';
import { PaywallKey, usePaywallState } from '@core/constant/PaywallState';
import {
  getUploadFileSize,
  nativeUploadChecksum,
  resolveUploadSource,
  type UploadSource,
  uploadNativeStagedFileToPresignedUrl,
} from '@core/mobile/nativeStagedUpload';
import { fireAndForget } from '@core/util/fireAndForget';
import { holdAutomaticReload } from '@core/util/reloadForNewerBuild';
import { type ResultError, ThrownResultError } from '@core/util/result';
import { cacheSessionGeneration } from '@graphql-cache/session-generation';
import { Telemetry } from '@macro-inc/observability';
import { cachedUserId } from '@queries/auth/cached-user-id';
import { refetchSoupEntity } from '@queries/soup/cache';
import { waitForDocumentContentReady } from '@queries/storage/document-location';
import { refreshActiveGraphqlFoldersQueries } from '@queries/storage/graphql-folders';
import {
  DOCUMENT_NAME_TOO_LONG_CODE,
  storageServiceClient,
} from '@service-storage/client';
import type { UploadFolderProgress } from '@service-storage/generated/schemas/uploadFolderProgress';
import { filenameWithoutExtension } from '@service-storage/util/filename';
import { uploadToPresignedUrl } from '@service-storage/util/uploadToPresignedUrl';
import { storageWS } from '@service-storage/websocket';
import { Mutex } from 'async-mutex';
import { match } from 'ts-pattern';
import { FileTypeMap } from '../fileTypeMap';
import { waitForFolderUpload } from './folderUploadStatus';
import {
  forgetPendingFolderUpload,
  type PendingFolderUpload,
  readPendingFolderUploads,
  rememberPendingFolderUpload,
} from './pendingFolderUploads';
import { uploadDocx } from './uploadDocx';

/**
 * Thrown when the backend rejects a document name as too long. Carries the
 * limit so the UI can render its own copy without hardcoding the number.
 */
export class DocumentNameTooLongError extends Error {
  constructor(public readonly maxLength?: number) {
    super('Document name too long');
    this.name = 'DocumentNameTooLongError';
  }
}

type DocumentUploadResult = {
  type: 'document';
  name: string;
  documentId: string;
  fileType: FileTypeString | undefined;
};

type PendingFolderUploadResult = {
  type: 'folder';
  name: string;
  /** Only the hosted process has durable request status. */
  requestId?: string;
  projectId: Promise<string | undefined>;
};

export type UploadSuccess = DocumentUploadResult | PendingFolderUploadResult;

export type UploadFileOptions = {
  // upload to a specific project
  projectId?: string;
  // hide the upload progress indicator toast
  hideProgressIndicator?: boolean;
  // skip waiting for docx processing before returning success response (i.e. unzipping bom parts or pdf conversion)
  skipWaitForDocxProcessing?: boolean;
  // skip analytics tracking
  skipAnalytics?: boolean;
  // if a zip file is uploaded, extract as a folder
  unzipFolder?: boolean;
  // maps to a preferred dss file type
  fileType?: FileTypeString;
};

// The private upload finishes storage and any Office conversion in the PUT.
// Queue before reserving so a batch doesn't race the worker or age its tickets.
const privateUploadSlot = new Mutex();

/** @internal you should be using core/util/upload */
export async function upload(
  file: File,
  options?: UploadFileOptions
): Promise<UploadSuccess> {
  const name = filenameWithoutExtension(file.name) ?? file.name;
  const progress = options?.hideProgressIndicator
    ? undefined
    : trackUpload(name, getUploadFileSize(file));

  try {
    const send = () => uploadWithProgress(file, name, options, progress);
    let result: UploadSuccess;
    if (import.meta.env.MODE === 'selfhost' && !options?.unzipFolder) {
      const user = cachedUserId();
      result = await privateUploadSlot.runExclusive(() => {
        if (cachedUserId() !== user) {
          throw new Error('Account changed before upload started');
        }
        return send();
      });
    } else {
      result = await send();
    }
    if (result.type === 'folder') {
      // The server keeps unpacking the folder after the zip is sent.
      fireAndForget(
        result.projectId.finally(() => progress?.done()),
        'file-upload'
      );
    } else {
      progress?.done();
    }
    return result;
  } catch (error) {
    progress?.done();
    throw error;
  }
}

async function uploadWithProgress(
  file: File,
  name: string,
  options: UploadFileOptions | undefined,
  progress: UploadProgressHandle | undefined
): Promise<UploadSuccess> {
  const { showPaywall } = usePaywallState();

  // TODO: remove toast logic from dss upload util
  const handleUploadError = (
    err: ResultError<string>[] | Error | string
  ): never => {
    if (err instanceof Error) throw err;
    if (Array.isArray(err)) {
      if (err[0]?.code === DOCUMENT_NAME_TOO_LONG_CODE) {
        let maxLength: number | undefined;
        try {
          maxLength = (JSON.parse(err[0].message) as { maxLength?: number })
            .maxLength;
        } catch {
          maxLength = undefined;
        }
        throw new DocumentNameTooLongError(maxLength);
      }

      const isPaywallError = err[0]?.message.includes('403');
      if (isPaywallError) {
        showPaywall(PaywallKey.FILE_LIMIT);
        throw new ThrownResultError([
          { code: 'FORBIDDEN', message: 'Forbidden', status: 403 },
        ]);
      }

      throw new ThrownResultError(err);
    }

    throw new Error(err);
  };

  const { type: mimeType } = file;

  // Determine file type and mime type
  let fileTypeOrExtension =
    options?.fileType || blockAcceptedMimetypeToFileExtension[mimeType];
  const fileExtension = file.name.split('.').pop()?.toLowerCase();

  // Many file types have "" as the mimeType on upload
  // In that case, we default to the file extension as the fileType
  if (!fileTypeOrExtension) {
    fileTypeOrExtension = fileExtension ?? '';
  }
  const isZip = fileTypeOrExtension === 'zip';

  if (!options?.skipAnalytics) {
    analytics.track('upload_file', {
      fileType: fileTypeOrExtension,
      fileName: file.name,
      fileSize: getUploadFileSize(file),
      destination: 'dss',
      folder: isZip,
    });
  }

  if (isZip && options?.unzipFolder) {
    return uploadFolderZip(file, name, options, progress, handleUploadError);
  }

  const privateDrive = import.meta.env.MODE === 'selfhost';
  const user = privateDrive ? cachedUserId() : undefined;
  let source: UploadSource;
  try {
    source = await resolveUploadSource(file, progress?.preparing);
  } catch (error) {
    return handleUploadError(error instanceof Error ? error : String(error));
  }
  const { sha } = source;
  const putFile = async (
    presignedUrl: string,
    type: MimeType
  ): Promise<ResultError<string>[] | null> => {
    if (source.kind === 'file') {
      const uploadResult = await uploadToPresignedUrl({
        presignedUrl,
        buffer: source.file,
        sha,
        type,
        onProgress: progress?.sending,
      });
      if (uploadResult.isErr()) return uploadResult.error;
      progress?.processing();
      return null;
    }
    // Native builds before progress reporting never call `onProgress`.
    progress?.sending(null);
    try {
      await uploadNativeStagedFileToPresignedUrl(
        { ...source.staged, mimeType: type },
        presignedUrl,
        nativeUploadChecksum(sha),
        { onProgress: progress?.sending }
      );
      progress?.processing();
      return null;
    } catch (error) {
      console.error('Native staged upload failed', error);
      return [
        { code: 'NATIVE_UPLOAD_FAILED', message: 'Failed to upload file' },
      ];
    }
  };

  // Hosted Word uploads submit a job to the storage WebSocket. The private
  // PUT publishes both the original and its preview before returning success.
  const usesHostedDocxJob = fileTypeOrExtension === 'docx' && !privateDrive;
  let jobId: string | undefined;
  let docxProcessingPromise: Promise<boolean | undefined> | undefined;
  if (usesHostedDocxJob) {
    const [uploadJobPromise, processingPromise] = uploadDocx(
      storageWS.underlyingWebsocket
    );

    jobId = await uploadJobPromise;
    if (jobId == null) {
      console.error('failed to upload docx', sha);
      return handleUploadError([
        {
          code: 'DOCX_UPLOAD_JOB_FAILED',
          message: 'Failed to upload docx file',
        },
      ]);
    }
    if (!options?.skipWaitForDocxProcessing)
      docxProcessingPromise = processingPromise;
  }

  // Hashing can outlive the session that supplied the file, including bytes
  // read from a private mailbox. Never reserve it in the next user's Drive.
  if (privateDrive && cachedUserId() !== user) {
    throw new Error('Account changed while preparing upload');
  }
  // Create document
  const generation = cacheSessionGeneration.capture();
  const newfile = await storageServiceClient.createDocument({
    sha,
    documentName: file.name,
    jobId,
    projectId: options?.projectId,
    fileType: options?.fileType,
  });

  if (newfile.isErr()) {
    return handleUploadError(newfile.error);
  }

  const { metadata, presignedUrl, contentType, fileType } = newfile.value;
  const { documentId, documentVersionId } = metadata;
  const privateUploadUrl = privateDrive
    ? new URL(presignedUrl, globalThis.location.origin)
    : undefined;
  if (
    privateUploadUrl &&
    privateUploadUrl.origin !== globalThis.location.origin
  ) {
    return handleUploadError(
      'Private upload must stay on the workspace origin'
    );
  }

  const fallbackMime = fileType
    ? (FileTypeMap[fileType as keyof typeof FileTypeMap]?.mime as
        | MimeType
        | undefined)
    : undefined;
  const resolvedContentType = (contentType ||
    fallbackMime ||
    'application/octet-stream') as MimeType;

  const removeCreatedDocument = async () => {
    console.error('failed to upload', documentId, 'removing...');
    try {
      if (privateUploadUrl) {
        // Only the scoped private upload endpoint can retire a reservation. A
        // late failure or retry must not trash a file that became ready.
        await fetch(privateUploadUrl, { method: 'DELETE' });
      } else {
        await storageServiceClient.deleteDocument({ documentId });
      }
    } catch (deleteError) {
      console.error(
        'failed to remove document after upload failure',
        documentId,
        deleteError
      );
    }
  };

  let putFailure: ResultError<string>[] | null;
  try {
    putFailure = await putFile(presignedUrl, resolvedContentType);
  } catch (error) {
    await removeCreatedDocument();
    throw error;
  }

  if (putFailure !== null) {
    await removeCreatedDocument();
    return handleUploadError(putFailure);
  }

  // Both transports use the same versioned readiness check. Hosted DOCX uses
  // its existing WebSocket notification instead.
  if (fileType !== 'docx' || privateDrive) {
    const readyLocation = await waitForDocumentContentReady({
      documentId,
      versionId: documentVersionId,
    }).catch((error) => {
      console.warn('failed while waiting for document upload readiness', error);
      return undefined;
    });
    if (readyLocation?.content.state !== 'ready') {
      if (privateDrive) {
        return handleUploadError('Could not confirm that the upload is ready');
      }
      console.warn('document upload did not become ready before timeout', {
        documentId,
        fileType,
      });
    }
  }

  if (docxProcessingPromise) {
    await docxProcessingPromise;
  }

  if (cacheSessionGeneration.isCurrent(generation)) {
    refetchSoupEntity(documentId, 'document', {
      ownTouch: true,
      refreshGraphql: true,
    });
  }

  return {
    type: 'document',
    name,
    documentId,
    fileType,
  };
}

/**
 * Sends a folder zipped by `zipFiles`. The zip is uploaded straight from the
 * picked files with the hash it was written with, so it is never read whole
 * into memory, then followed through the server's extraction.
 */
async function uploadFolderZip(
  file: File,
  name: string,
  options: UploadFileOptions,
  progress: UploadProgressHandle | undefined,
  handleUploadError: (err: ResultError<string>[] | Error | string) => never
): Promise<PendingFolderUploadResult> {
  const picked = getPickedFolder(file);
  if (import.meta.env.MODE === 'selfhost' && picked) {
    return {
      type: 'folder',
      name,
      projectId: uploadPickedFolder(picked, options.projectId, progress),
    };
  }

  const sha = getFolderZipSha256(file);
  if (!sha) return handleUploadError('Folder was not prepared for upload');

  const generation = cacheSessionGeneration.capture();
  const requestId = await Telemetry.span('folder_upload.send', async (span) => {
    span.setAttr('folder_upload.zip_bytes', file.size);
    const res = await storageServiceClient.projects.createUploadZipRequest({
      sha,
      name,
      parentId: options.projectId,
    });
    if (res.isErr()) {
      return handleUploadError(res.error);
    }

    const { presignedUrl, requestId } = res.value;
    if (!presignedUrl || !requestId) {
      return handleUploadError('Failed to upload zip file');
    }
    span.setAttr('folder_upload.request_id', requestId);

    const sent = await uploadToPresignedUrl({
      presignedUrl,
      buffer: file,
      sha,
      type: 'application/zip',
      onProgress: progress?.sending,
    });
    if (sent.isErr()) {
      return handleUploadError(sent.error);
    }
    return requestId;
  });
  progress?.processing(null);

  // Lets a tab opened or reloaded later show how the folder ends.
  const userId = cachedUserId();
  const sentAt = Date.now();
  if (userId) rememberPendingFolderUpload(userId, { requestId, name, sentAt });

  return {
    type: 'folder',
    name,
    requestId,
    projectId: settleFolderUpload(requestId, name, progress, {
      userId,
      sentAt,
      resumed: false,
      generation,
    }),
  };
}

/**
 * Uploads a self-hosted picked folder one file at a time: each folder on a
 * path is created once, under the destination, before the files inside it.
 * Resolves to the top folder's id, or undefined if it could not be created.
 */
async function uploadPickedFolder(
  { files, fileDetails, folderPaths }: PickedFolder,
  destinationId: string | undefined,
  progress: UploadProgressHandle | undefined
): Promise<string | undefined> {
  // A reload into a newer build would cut the remaining files off.
  const releaseReloadHold = holdAutomaticReload();
  const folderIds = new Map<string, string>();
  const folderId = async (path: string): Promise<string> => {
    const known = folderIds.get(path);
    if (known) return known;

    const slash = path.lastIndexOf('/');
    const parentId =
      slash < 0 ? destinationId : await folderId(path.slice(0, slash));
    const created = await storageServiceClient.projects.create({
      name: path.slice(slash + 1),
      projectParentId: parentId,
    });
    if (created.isErr()) throw new Error(`Could not create ${path}`);
    folderIds.set(path, created.value.id);
    return created.value.id;
  };

  const rootPath = (fileDetails[0]?.path ?? folderPaths[0]).split('/')[0];
  let failed = 0;
  try {
    const rootId = await folderId(rootPath);
    for (const path of folderPaths) {
      await folderId(path).catch(() => failed++);
    }
    for (const [index, file] of files.entries()) {
      const path = fileDetails[index].path;
      try {
        const projectId = await folderId(path.slice(0, path.lastIndexOf('/')));
        await upload(file, {
          projectId,
          hideProgressIndicator: true,
          skipAnalytics: true,
        });
      } catch {
        failed++;
      }
      progress?.processing((index + 1) / files.length);
    }
    if (failed) {
      toast.alert(
        t('workspaceDrive.folderUploadPartial', {
          count: failed,
          name: rootPath,
        })
      );
    }
    return rootId;
  } catch {
    toast.failure(t('workspaceDrive.folderUploadFailed', { name: rootPath }));
    return undefined;
  } finally {
    releaseReloadHold();
  }
}

/**
 * Request ids this tab has followed, so it shows each folder's end once even
 * if another tab's write brings back a record it already settled.
 */
const followedFolderUploads = new Set<string>();

/**
 * Follows the account's pending folders that this tab isn't following yet,
 * sent before the page loaded or from another tab, showing each as
 * Processing until the server says how it ended.
 */
export function resumePendingFolderUploads(userId: string): Promise<void>[] {
  return readPendingFolderUploads(userId)
    .filter((upload) => !followedFolderUploads.has(upload.requestId))
    .map((upload) => followResumedFolderUpload(userId, upload));
}

async function followResumedFolderUpload(
  userId: string,
  upload: PendingFolderUpload
) {
  const progress = trackUpload(upload.name, 0);
  progress.processing(null);
  try {
    await settleFolderUpload(upload.requestId, upload.name, progress, {
      userId,
      sentAt: upload.sentAt,
      resumed: true,
      generation: cacheSessionGeneration.capture(),
    });
  } finally {
    progress.done();
  }
}

function partialUploadMessage(
  name: string,
  progress: UploadFolderProgress | undefined
): string {
  if (!progress || progress.filesFailed === 0) {
    return t('workspaceDrive.folderUploadSomeFilesFailed', { name });
  }
  return t('workspaceDrive.folderUploadFilesFailed', {
    name,
    count: progress.filesFailed,
    total: progress.filesTotal,
  });
}

function refreshUploadedFolder(
  projectId: string | undefined,
  generation: string
) {
  if (!projectId || !cacheSessionGeneration.isCurrent(generation)) return;
  refetchSoupEntity(projectId, 'project', {
    ownTouch: true,
    refreshGraphql: true,
  });
  fireAndForget(refreshActiveGraphqlFoldersQueries(), 'folder-upload');
}

/**
 * Waits for the server to finish the folder and tells the user how it ended.
 * Resolves to the created folder's id, or undefined when there is none.
 */
async function settleFolderUpload(
  requestId: string,
  name: string,
  progress: UploadProgressHandle | undefined,
  follow: {
    userId: string | undefined;
    sentAt: number;
    resumed: boolean;
    generation: string;
  }
): Promise<string | undefined> {
  followedFolderUploads.add(requestId);
  const { generation } = follow;
  // A reload resumes the folder, but an automatic one would still interrupt it.
  const releaseReloadHold = holdAutomaticReload();
  try {
    const outcome = await Telemetry.span(
      'folder_upload.server',
      async (span) => {
        span.setAttr('folder_upload.request_id', requestId);
        span.setAttr('folder_upload.resumed', follow.resumed);
        const outcome = await waitForFolderUpload(
          requestId,
          (fraction) => progress?.processing(fraction),
          { sentAt: follow.sentAt }
        );
        span.setAttr('folder_upload.outcome', outcome.status);
        if (outcome.status === 'failed' || outcome.status === 'unknown') {
          span.error(new Error(`folder upload ended ${outcome.status}`));
        }
        return outcome;
      }
    );
    if (follow.userId) forgetPendingFolderUpload(follow.userId, requestId);
    return match(outcome)
      .with({ status: 'completed' }, ({ projectId }) => {
        refreshUploadedFolder(projectId, generation);
        toast.success(t('workspaceDrive.uploaded', { name }));
        return projectId;
      })
      .with({ status: 'partially_completed' }, ({ projectId, progress }) => {
        refreshUploadedFolder(projectId, generation);
        toast.alert(partialUploadMessage(name, progress));
        return projectId;
      })
      .with({ status: 'failed' }, () => {
        toast.failure(t('workspaceDrive.folderUploadFailed', { name }));
        return undefined;
      })
      .with({ status: 'unknown' }, () => {
        // A resumed folder may have been sent long ago; don't promise it soon.
        toast.alert(
          follow.resumed
            ? t('workspaceDrive.folderUploadUnconfirmed', { name })
            : t('workspaceDrive.folderUploadCheckLater', { name })
        );
        return undefined;
      })
      .exhaustive(() => undefined);
  } finally {
    releaseReloadHold();
  }
}
