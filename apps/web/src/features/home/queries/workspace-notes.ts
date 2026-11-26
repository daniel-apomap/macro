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
import { useInfiniteQuery, useMutation } from '@tanstack/solid-query';

export const workspaceNoteUrl = (id: string) =>
  `${ROUTER_BASE_CONCAT}md/${encodeURIComponent(id)}`;

function workspaceNotesOptions(query: string, scope: QueryAccount | undefined) {
  return {
    queryKey: ['workspace-notes', scope?.userId, scope?.session, query],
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
                },
              },
              { signal }
            )
          : searchClient.workspaceDocuments(params, signal)
      );
    },
  };
}

export function useWorkspaceNotes(term: () => string) {
  const account = useQueryAccount();
  return useInfiniteQuery(() =>
    workspaceNotesOptions(term().trim(), account())
  );
}

export function useNewWorkspaceNote() {
  const account = useQueryAccount();
  return useMutation(() => ({
    meta: { queryAccount: account() },
    mutationFn: async (title: string, ctx) => {
      const scope = mutationQueryAccount(ctx);
      assertQueryAccount(scope);
      const id = await createMarkdownFile({
        title: title.trim() || 'Untitled',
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
      args: { id: string; email: string; level: 'view' | 'edit' | null },
      ctx
    ) => {
      const scope = mutationQueryAccount(ctx);
      assertQueryAccount(scope);
      const entity = { entityType: 'document' as const, entityId: args.id };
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
