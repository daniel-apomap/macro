import { SERVER_HOSTS, staticFileIdEndpoint } from '@core/constant/servers';
import {
  type FetchWithTokenErrorCode,
  fetchWithToken,
} from '@core/util/fetchWithToken';
import { platformFetch } from '@core/util/platformFetch';
import type { ObjectLike, ResultError } from '@core/util/result';
import type { SafeFetchInit } from '@core/util/safeFetch';
import {
  type FetchProgress,
  fetchPresignedBlobWithProgress,
} from '@service-storage/util/fetchPresigned';
import type { Result } from 'neverthrow';
import type { FileMetadata } from './generated/schemas/fileMetadata';
import type { PutFileRequest } from './generated/schemas/putFileRequest';
import type { PutFileResponse } from './generated/schemas/putFileResponse';

const staticFileHost = `${SERVER_HOSTS['static-file']}`;

function staticFetch(
  url: string,
  init?: SafeFetchInit
): Promise<Result<void, ResultError<FetchWithTokenErrorCode>[]>>;
function staticFetch<T extends ObjectLike>(
  url: string,
  init?: SafeFetchInit
): Promise<Result<T, ResultError<FetchWithTokenErrorCode>[]>>;
function staticFetch<T extends ObjectLike = never>(
  url: string,
  init?: SafeFetchInit
):
  | Promise<Result<T, ResultError<FetchWithTokenErrorCode>[]>>
  | Promise<Result<void, ResultError<FetchWithTokenErrorCode>[]>> {
  return fetchWithToken<T>(`${staticFileHost}${url}`, init);
}

type WithFileId = { file_id: string };

export const staticFileClient = {
  /** Private workspace media inherits its document's permissions. Keep the
   * same id if fetchWithToken has to refresh the cookie and retry the PUT. */
  async uploadDocumentMedia(documentId: string, file: File) {
    const id = crypto.randomUUID();
    return fetchWithToken<{ id: string }>(
      `${SERVER_HOSTS['document-storage-service']}/documents/${encodeURIComponent(documentId)}/media/${id}`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/octet-stream' },
        body: file,
      }
    );
  },
  getFileBlob(
    args: WithFileId,
    options: {
      signal: AbortSignal;
      onProgress: (progress: FetchProgress) => void;
    }
  ) {
    return fetchPresignedBlobWithProgress(
      staticFileIdEndpoint(args.file_id),
      options.onProgress,
      { signal: options.signal }
    );
  },
  async makePresignedUrl(args: PutFileRequest, purpose?: 'profile_picture') {
    const query = purpose ? `?purpose=${purpose}` : '';
    return (
      await staticFetch<PutFileResponse>(`/api/file${query}`, {
        method: 'PUT',
        body: JSON.stringify(args),
      })
    ).map((result) => result);
  },
  async getMetadata(args: WithFileId) {
    return (
      await staticFetch<FileMetadata>(`/api/file/metadata/${args.file_id}`, {
        method: 'GET',
      })
    ).map((result) => result);
  },

  async deleteFile(args: WithFileId) {
    return await staticFetch(`/api/file/${args.file_id}`, {
      method: 'DELETE',
    });
  },

  async getFile(args: WithFileId) {
    return await staticFetch(`/file/${args.file_id}`, { method: 'GET' });
  },

  async uploadToPresignedUrl(args: {
    url: string;
    blob: Blob | File;
    contentType?: string;
    signal?: AbortSignal;
  }) {
    const result = await platformFetch(args.url, {
      method: 'PUT',
      body: args.blob,
      headers: args.contentType ? { 'Content-Type': args.contentType } : {},
      signal: args.signal,
    });
    return { success: result.ok, status: result.status };
  },
};
