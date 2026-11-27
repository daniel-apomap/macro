import { ROUTER_BASE_CONCAT } from '@app/constants/routerBase';
import { createMarkdownFile, createTaskForAccount } from '@core/util/create';
import { throwOnErr } from '@core/util/result';
import {
  accessRequestsClient,
  refreshSharedAccess,
} from '@queries/access-requests/requests';
import {
  assertQueryAccount,
  mutationQueryAccount,
  type QueryAccount,
} from '@queries/auth/account-scope';
import { useQueryAccount } from '@queries/auth/use-query-account';
import { searchClient } from '@service-search/client';
import type { UnifiedSearchResponse } from '@service-search/generated/models/unifiedSearchResponse';
import { dssFetch, storageServiceClient } from '@service-storage/client';
import {
  useInfiniteQuery,
  useMutation,
  useQueryClient,
} from '@tanstack/solid-query';
import { readWorkspaceMarkdown } from '../core/read-workspace-markdown';

export const workspaceNoteUrl = (id: string) =>
  `${ROUTER_BASE_CONCAT}md/${encodeURIComponent(id)}`;

function workspaceNotesOptions(
  query: string,
  scope: QueryAccount | undefined,
  folder: string | undefined,
  board: boolean
) {
  return {
    queryKey: [
      'workspace-notes',
      scope?.userId,
      scope?.session,
      board,
      query,
      folder,
    ],
    enabled: !!scope,
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page: UnifiedSearchResponse) =>
      page.next_cursor ?? undefined,
    queryFn: ({
      pageParam,
      signal,
    }: {
      pageParam: string | undefined;
      signal: AbortSignal;
    }) => {
      const params = { cursor: pageParam, page_size: 40 };
      return throwOnErr(() =>
        query
          ? searchClient.search(
              {
                params,
                request: {
                  query,
                  match_type: 'partial',
                  search_on: 'name_content',
                  filters: {
                    document_filters: {
                      ...(folder && { project_ids: [folder] }),
                      ...(board && { sub_types: ['task'] }),
                    },
                  },
                },
              },
              { signal }
            )
          : searchClient.workspaceDocuments(params, signal, folder, board)
      );
    },
  };
}

export function useWorkspaceNotes(
  term: () => string,
  folder: () => string | undefined,
  board: () => boolean
) {
  const account = useQueryAccount();
  return useInfiniteQuery(() =>
    workspaceNotesOptions(term().trim(), account(), folder(), board())
  );
}

export function useNewWorkspaceNote() {
  const account = useQueryAccount();
  return useMutation(() => ({
    meta: { queryAccount: account() },
    mutationFn: async (
      args:
        | {
            title: string;
            folder?: string;
            task?: boolean;
            shareWithTeam?: boolean;
          }
        | { file: File; folder?: string },
      ctx
    ) => {
      const scope = mutationQueryAccount(ctx);
      assertQueryAccount(scope);
      const input =
        'file' in args
          ? await readWorkspaceMarkdown(args.file)
          : { title: args.title.trim() || 'Untitled' };
      assertQueryAccount(scope);
      const id =
        'task' in args && args.task
          ? await createTaskForAccount(scope, {
              title: input.title,
              projectId: args.folder,
              shareWithTeam: args.shareWithTeam ?? false,
            })
          : await createMarkdownFile({ ...input, projectId: args.folder });
      if (!id) throw new Error('Could not create note');
      assertQueryAccount(scope);
      return id;
    },
    onSuccess: (id) => window.location.assign(workspaceNoteUrl(id)),
  }));
}

export function useWorkspaceGrant() {
  const account = useQueryAccount();
  return useMutation(() => ({
    meta: { queryAccount: account() },
    mutationFn: async (
      args: {
        id: string;
        type: 'document' | 'project';
        email: string;
        level: 'view' | 'edit' | null;
      },
      ctx
    ) => {
      const scope = mutationQueryAccount(ctx);
      assertQueryAccount(scope);
      const entity = { entityType: args.type, entityId: args.id };
      await throwOnErr(() =>
        accessRequestsClient.setGrant(
          entity,
          `macro|${args.email.trim().toLowerCase()}`,
          args.level
        )
      );
      assertQueryAccount(scope);
      refreshSharedAccess(entity);
    },
  }));
}

export function useWorkspaceFolders(trash = false) {
  const account = useQueryAccount();
  return useInfiniteQuery(() => workspaceFolderOptions(account(), trash));
}

function workspaceFolderOptions(
  scope: QueryAccount | undefined,
  trash: boolean
) {
  return {
    queryKey: ['workspace-folders', scope?.userId, scope?.session, trash],
    enabled: !!scope,
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page: UnifiedSearchResponse) =>
      page.next_cursor ?? undefined,
    queryFn: ({
      pageParam,
      signal,
    }: {
      pageParam: string | undefined;
      signal: AbortSignal;
    }) =>
      throwOnErr(() =>
        searchClient.workspaceFolders({ cursor: pageParam }, signal, trash)
      ),
  };
}

export function useNewWorkspaceFolder() {
  const account = useQueryAccount();
  const client = useQueryClient();
  return useMutation(() => ({
    meta: { queryAccount: account() },
    mutationFn: async (
      args: { name: string; projectParentId?: string },
      ctx
    ) => {
      const scope = mutationQueryAccount(ctx);
      assertQueryAccount(scope);
      const folder = await throwOnErr(() =>
        storageServiceClient.projects.create(args)
      );
      assertQueryAccount(scope);
      await client.invalidateQueries({
        queryKey: ['workspace-folders', scope.userId, scope.session],
      });
      return folder;
    },
  }));
}

type FilingChange =
  | { action: 'rename'; id: string; name: string }
  | { action: 'trash' | 'restore'; id: string }
  | { action: 'move'; id: string; folder: string };

const moveWorkspaceNote = (id: string, folder: string) =>
  throwOnErr(() =>
    storageServiceClient.editDocument({ documentId: id, projectId: folder })
  );

export function useMoveWorkspaceNotes() {
  const account = useQueryAccount();
  const client = useQueryClient();
  return useMutation(() => ({
    meta: { queryAccount: account() },
    mutationFn: async (
      { ids, folder }: { ids: string[]; folder: string },
      ctx
    ) => {
      const scope = mutationQueryAccount(ctx);
      const failed: string[] = [];
      if (!ids.length || ids.length > 40)
        throw new Error('Select one to 40 documents.');
      for (const id of new Set(ids)) {
        // Each move updates inherited access in its own server transaction.
        // Stop at an account switch. Do not retry successes under new grants.
        assertQueryAccount(scope);
        try {
          await moveWorkspaceNote(id, folder);
        } catch {
          failed.push(id);
        }
      }
      assertQueryAccount(scope);
      await client.invalidateQueries({
        queryKey: ['workspace-notes', scope.userId, scope.session],
      });
      assertQueryAccount(scope);
      return failed;
    },
  }));
}

export function useWorkspaceFiling() {
  const account = useQueryAccount();
  const client = useQueryClient();
  return useMutation(() => ({
    meta: { queryAccount: account() },
    mutationFn: async (change: FilingChange, ctx) => {
      const scope = mutationQueryAccount(ctx);
      assertQueryAccount(scope);
      const path = `/projects/${encodeURIComponent(change.id)}`;
      switch (change.action) {
        case 'move':
          await moveWorkspaceNote(change.id, change.folder);
          break;
        case 'rename':
          await throwOnErr(() =>
            dssFetch(path, {
              method: 'PATCH',
              body: JSON.stringify({ name: change.name }),
            })
          );
          break;
        case 'trash':
          await throwOnErr(() => dssFetch(path, { method: 'DELETE' }));
          break;
        case 'restore':
          await throwOnErr(() =>
            dssFetch(`${path}/revert_delete`, { method: 'PUT' })
          );
          break;
      }
      assertQueryAccount(scope);
      await Promise.all(
        ['workspace-notes', 'workspace-folders'].map((key) =>
          client.invalidateQueries({
            queryKey: [key, scope.userId, scope.session],
          })
        )
      );
    },
  }));
}
