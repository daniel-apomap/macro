import { throwOnErr } from '@core/util/result';
import {
  assertQueryAccount,
  mutationQueryAccount,
  type QueryAccount,
} from '@queries/auth/account-scope';
import {
  dismissWorkspaceNotification,
  listWorkspaceNotifications,
} from '@service-storage/workspace-notifications';
import { queryOptions, useMutation, useQuery } from '@tanstack/solid-query';
import { z } from 'zod';

const pageSchema = z.object({
  items: z.array(
    z.object({
      eventId: z.string().uuid(),
      documentId: z.string().uuid(),
      documentName: z.string(),
    })
  ),
  nextCursor: z.string().uuid().nullable(),
});

const notificationKey = (account: QueryAccount) =>
  ['workspace-share-notifications', account.userId, account.session] as const;

function workspaceNotificationsOptions(
  account: QueryAccount,
  cursor: string | undefined
) {
  return queryOptions({
    queryKey: [...notificationKey(account), cursor],
    gcTime: 0,
    staleTime: 0,
    retry: false,
    refetchOnMount: 'always',
    refetchOnWindowFocus: 'always',
    queryFn: async ({ signal }) => {
      assertQueryAccount(account);
      const data = await throwOnErr(() =>
        listWorkspaceNotifications(cursor, signal)
      );
      assertQueryAccount(account);
      return pageSchema.parse(data);
    },
  });
}

export function useWorkspaceNotifications(
  account: QueryAccount,
  before: () => string | undefined
) {
  return useQuery(() => workspaceNotificationsOptions(account, before()));
}

export function useDismissWorkspaceNotification(account: QueryAccount) {
  return useMutation(() => ({
    meta: { queryAccount: account },
    gcTime: 0,
    mutationFn: async (id: string, context) => {
      const scope = mutationQueryAccount(context);
      assertQueryAccount(scope);
      await throwOnErr(() => dismissWorkspaceNotification(id));
      assertQueryAccount(scope);
      await context.client.invalidateQueries({
        queryKey: notificationKey(scope),
      });
    },
  }));
}
