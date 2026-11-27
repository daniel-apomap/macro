import { thrownResultErrorHasCode, throwOnErr } from '@core/util/result';
import { Telemetry } from '@macro-inc/observability';
import {
  assertQueryAccount,
  isCurrentQueryAccount,
  type QueryAccount,
} from '@queries/auth/account-scope';
import { dssFetch } from '@service-storage/client';
import type {
  CreateSavedViewDefinitionRequest,
  SavedViewDefinition,
  SavedViewDefinitionPage,
  UpdateSavedViewDefinitionRequest,
} from '@service-storage/generated/schemas';
import {
  infiniteQueryOptions,
  useInfiniteQuery,
  useMutation,
  useQueryClient,
} from '@tanstack/solid-query';
import { onCleanup } from 'solid-js';
import {
  WORKSPACE_SAVED_VIEW_KIND,
  type WorkspaceSavedViewConfig,
} from '../core/workspace-saved-view';
import { workspaceSavedViewsKey } from './keys';

const PATH = '/saved_views/definitions';

function requirePersonalView(view: SavedViewDefinition, account: QueryAccount) {
  if (view.ownerId !== account.userId || view.sharedTeamId != null) {
    throw new Error('Unexpected workspace saved-view owner or share');
  }
}

function workspaceSavedViewsOptions(account: QueryAccount) {
  return infiniteQueryOptions({
    queryKey: workspaceSavedViewsKey(account),
    initialPageParam: '',
    getNextPageParam: (page: SavedViewDefinitionPage) =>
      page.nextCursor ?? undefined,
    staleTime: 0,
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
    queryFn: async ({ pageParam, signal }) => {
      assertQueryAccount(account);
      const params = new URLSearchParams({ kind: WORKSPACE_SAVED_VIEW_KIND });
      if (pageParam) params.set('after', pageParam);
      const page = await throwOnErr(() =>
        dssFetch<SavedViewDefinitionPage>(`${PATH}?${params}`, { signal })
      );
      assertQueryAccount(account);
      for (const view of page.views) requirePersonalView(view, account);
      return page;
    },
  });
}

export function useWorkspaceSavedViews(account: QueryAccount) {
  return useInfiniteQuery(() => workspaceSavedViewsOptions(account));
}

export type WorkspaceSavedViewChange =
  | {
      action: 'create';
      id: string;
      name: string;
      config: WorkspaceSavedViewConfig;
    }
  | { action: 'rename'; id: string; expectedRevision: number; name: string }
  | { action: 'delete'; id: string; expectedRevision: number };

async function writeWorkspaceSavedView(
  change: WorkspaceSavedViewChange,
  account: QueryAccount,
  signal: AbortSignal
) {
  assertQueryAccount(account);
  return Telemetry.span('workspace.saved_view.write', async (span) => {
    span.setAttr('saved_view.id', change.id);
    span.setAttr('saved_view.action', change.action);
    const path = `${PATH}/${encodeURIComponent(change.id)}`;
    if (change.action === 'delete') {
      await throwOnErr(() =>
        dssFetch(`${path}?expectedRevision=${change.expectedRevision}`, {
          method: 'DELETE',
          signal,
        })
      );
      assertQueryAccount(account);
      return;
    }

    const view = await throwOnErr(() => {
      if (change.action === 'create') {
        const body: CreateSavedViewDefinitionRequest = {
          id: change.id,
          name: change.name,
          config: change.config,
        };
        return dssFetch<SavedViewDefinition>(PATH, {
          method: 'POST',
          body: JSON.stringify(body),
          signal,
        });
      }
      const body: UpdateSavedViewDefinitionRequest = {
        name: change.name,
        expectedRevision: change.expectedRevision,
      };
      return dssFetch<SavedViewDefinition>(path, {
        method: 'PATCH',
        body: JSON.stringify(body),
        signal,
      });
    });
    assertQueryAccount(account);
    requirePersonalView(view, account);
  });
}

export function isSavedViewChanged(error: unknown) {
  return (
    thrownResultErrorHasCode(error, 'CONFLICT') ||
    thrownResultErrorHasCode(error, 'NOT_FOUND')
  );
}

export function useWorkspaceSavedViewMutation(account: QueryAccount) {
  const client = useQueryClient();
  const abort = new AbortController();
  onCleanup(() => abort.abort());
  const queryKey = workspaceSavedViewsKey(account);
  return useMutation(() => ({
    networkMode: 'always',
    retry: false,
    mutationFn: (change: WorkspaceSavedViewChange) =>
      writeWorkspaceSavedView(change, account, abort.signal),
    onSettled: async (_result, error) => {
      if (
        !isCurrentQueryAccount(account) ||
        (error && !isSavedViewChanged(error))
      ) {
        return;
      }
      // Even a first-page read that started before the write must restart.
      await client.cancelQueries({ queryKey });
      if (isCurrentQueryAccount(account)) {
        await client.invalidateQueries({ queryKey });
      }
    },
  }));
}
