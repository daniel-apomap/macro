import { ROUTER_BASE_CONCAT } from '@app/constants/routerBase';
import { createMarkdownFile } from '@core/util/create';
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
import { storageServiceClient } from '@service-storage/client';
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
  folder?: string
) {
  return {
    queryKey: ['workspace-notes', scope?.userId, scope?.session, query, folder],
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
                  ...(folder && {
                    filters: { document_filters: { project_ids: [folder] } },
                  }),
                },
              },
              { signal }
            )
          : searchClient.workspaceDocuments(params, signal, folder)
      );
    },
  };
}

export function useWorkspaceNotes(
  term: () => string,
  folder: () => string | undefined
) {
  const account = useQueryAccount();
  return useInfiniteQuery(() =>
    workspaceNotesOptions(term().trim(), account(), folder())
  );
}

export function useNewWorkspaceNote() {
  const account = useQueryAccount();
  return useMutation(() => ({
    meta: { queryAccount: account() },
    mutationFn: async (
      args:
        | { title: string; folder?: string }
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
      const id = await createMarkdownFile({
        ...input,
        projectId: args.folder,
      });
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

export function useWorkspaceFolders() {
  const account = useQueryAccount();
  return useInfiniteQuery(() => workspaceFolderOptions(account()));
}

function workspaceFolderOptions(scope: QueryAccount | undefined) {
  return {
    queryKey: ['workspace-folders', scope?.userId, scope?.session],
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
        searchClient.workspaceFolders({ cursor: pageParam }, signal)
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
