import { SERVER_HOSTS } from '@core/constant/servers';
import { encodeBase64UrlUtf8 } from '@core/util/base64';
import { fireAndForget } from '@core/util/fireAndForget';
import { throwOnErr } from '@core/util/result';
import {
  assertQueryAccount,
  type QueryAccount,
} from '@queries/auth/account-scope';
import { dssFetch } from '@service-storage/client';
import {
  useInfiniteQuery,
  useMutation,
  useQueryClient,
} from '@tanstack/solid-query';
import { z } from 'zod';

const filePageSchema = z
  .object({
    files: z.array(
      z.object({
        id: z.string().uuid(),
        name: z.string(),
        size: z.number().int().nonnegative(),
      })
    ),
    next_cursor: z.string().uuid().nullable(),
    can_upload: z.boolean(),
    max_upload_bytes: z.number().int().positive(),
  })
  .nullable();

type FilePage = z.infer<typeof filePageSchema>;

const folderFilesPath = (folder: string) =>
  `/workspace/folders/${encodeURIComponent(folder)}/files`;

const folderFilePath = (folder: string, file: string) =>
  `${folderFilesPath(folder)}/${encodeURIComponent(file)}`;

export const workspaceFileDownloadUrl = (folder: string, file: string) =>
  `${SERVER_HOSTS['document-storage-service']}${folderFilePath(folder, file)}`;

const workspaceFilesKey = (scope: QueryAccount, folder: string) =>
  ['workspace-files', scope.userId, scope.session, folder] as const;

export function useWorkspaceFiles(scope: QueryAccount, folder: string) {
  return useInfiniteQuery(() => ({
    queryKey: workspaceFilesKey(scope, folder),
    initialPageParam: '',
    refetchOnMount: 'always',
    refetchOnWindowFocus: 'always',
    getNextPageParam: (page: FilePage) => page?.next_cursor ?? undefined,
    queryFn: async ({
      pageParam,
      signal,
    }: {
      pageParam: string;
      signal: AbortSignal;
    }) => {
      assertQueryAccount(scope);
      const cursor = pageParam
        ? `?before=${encodeURIComponent(pageParam)}`
        : '';
      const result = await throwOnErr(() =>
        dssFetch<Record<string, unknown> | null>(
          `${folderFilesPath(folder)}${cursor}`,
          { method: 'GET', signal }
        )
      );
      assertQueryAccount(scope);
      return filePageSchema.parse(result);
    },
  }));
}

export function useUploadWorkspaceFile(
  scope: QueryAccount,
  folder: string,
  signal: AbortSignal
) {
  const client = useQueryClient();
  return useMutation(() => ({
    retry: false,
    mutationFn: async ({ id, file }: { id: string; file: File }) => {
      assertQueryAccount(scope);
      await throwOnErr(() =>
        dssFetch(folderFilePath(folder, id), {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/octet-stream',
            'X-Workspace-Filename': encodeBase64UrlUtf8(file.name),
          },
          body: file,
          signal,
        })
      );
      assertQueryAccount(scope);

      // The upload is committed. A failed list refresh is not an upload failure.
      fireAndForget(
        client.invalidateQueries({
          queryKey: workspaceFilesKey(scope, folder),
        }),
        'workspace-files'
      );
    },
  }));
}
