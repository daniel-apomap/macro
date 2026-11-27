import { throwOnErr } from '@core/util/result';
import {
  assertQueryAccount,
  mutationQueryAccount,
  type QueryAccount,
} from '@queries/auth/account-scope';
import { useQueryAccount } from '@queries/auth/use-query-account';
import { dssFetch, storageServiceClient } from '@service-storage/client';
import {
  useInfiniteQuery,
  useMutation,
  useQueryClient,
} from '@tanstack/solid-query';
import { z } from 'zod';

const pageSchema = z.array(
  z.object({
    id: z.string().uuid(),
    name: z.string().nullable(),
    members: z.array(z.string()),
    can_manage: z.boolean().optional(),
  })
);

function conversationOptions(account: QueryAccount | undefined) {
  return {
    queryKey: ['workspace-conversations', account?.userId, account?.session],
    enabled: !!account,
    initialPageParam: '',
    queryFn: async ({
      pageParam,
      signal,
    }: {
      pageParam: string;
      signal: AbortSignal;
    }) =>
      pageSchema.parse(
        await throwOnErr(() =>
          dssFetch<unknown[]>(
            `/workspace/conversations${pageParam ? `?before=${encodeURIComponent(pageParam)}` : ''}`,
            { signal }
          )
        )
      ),
    getNextPageParam: (page: z.infer<typeof pageSchema>) =>
      page.length === 40 ? page.at(-1)?.id : undefined,
  };
}

export function useWorkspaceConversations() {
  const account = useQueryAccount();
  return useInfiniteQuery(() => conversationOptions(account()));
}

export function useOpenWorkspaceConversation() {
  const account = useQueryAccount();
  const client = useQueryClient();
  return useMutation(() => ({
    meta: { queryAccount: account() },
    mutationFn: async (input: string, ctx) => {
      const scope = mutationQueryAccount(ctx);
      assertQueryAccount(scope);
      const ids = [
        ...new Set(
          input.split(',').map((email) => `macro|${email.trim().toLowerCase()}`)
        ),
      ];
      const result = await throwOnErr(() =>
        ids.length === 1
          ? storageServiceClient.getOrCreateDirectMessage({
              recipient_id: ids[0],
            })
          : storageServiceClient.getOrCreatePrivateChannel({ recipients: ids })
      );
      assertQueryAccount(scope);
      await client.invalidateQueries({
        queryKey: conversationOptions(scope).queryKey,
      });
      assertQueryAccount(scope);
      return result.channel_id;
    },
  }));
}

export function useManageWorkspaceGroup() {
  const account = useQueryAccount();
  const client = useQueryClient();
  return useMutation(() => ({
    meta: { queryAccount: account() },
    mutationFn: async (
      input: { id: string; action: 'rename' | 'add' | 'remove'; value: string },
      ctx
    ) => {
      const scope = mutationQueryAccount(ctx);
      assertQueryAccount(scope);
      const channel_id = input.id;
      const value = input.value.trim();
      if (input.action === 'rename') {
        await throwOnErr(() =>
          storageServiceClient.patchChannel({ channel_id, channel_name: value })
        );
      } else {
        const args = {
          channel_id,
          participants: [`macro|${value.toLowerCase()}`],
        };
        await throwOnErr(() =>
          input.action === 'add'
            ? storageServiceClient.addParticipantsToChannel(args)
            : storageServiceClient.removeParticipantsFromChannel(args)
        );
      }
      assertQueryAccount(scope);
      await client.invalidateQueries({
        queryKey: conversationOptions(scope).queryKey,
      });
    },
  }));
}
