import { ENABLE_UPSTREAM_WORKSPACE_CHANNELS } from '@core/constant/featureFlags';
import { fireAndForget } from '@core/util/fireAndForget';
import { useEntitySubscription } from '@service-connection/client';
import type { TrackEntityMessage } from '@service-connection/generated/schemas/trackEntityMessage';
import type { MessageParent } from '@service-storage/messages';
import { type Accessor, createEffect, onCleanup } from 'solid-js';
import { useQueryAccount } from '../auth/use-query-account';
import { queryClient } from '../client';
import { messageKeys } from './keys';

function invalidateParent(
  entity: Pick<TrackEntityMessage, 'entity_id' | 'entity_type'>
) {
  const parent = { type: entity.entity_type, id: entity.entity_id };
  for (const key of [
    messageKeys.messages,
    messageKeys.messagesByIds,
    messageKeys.threadReplies,
  ]) {
    queryClient.invalidateQueries({ queryKey: [...key._def, parent] });
  }
}

/** Each view holds a reference to its source parent's tracking subscription. */
export function useMessageSubscription(parent: Accessor<MessageParent>) {
  if (import.meta.env.MODE === 'selfhost') {
    const account = useQueryAccount();
    createEffect(() => {
      const p = parent(),
        scope = account();
      if (!scope || !['document', 'channel'].includes(p.type) || !p.id) return;
      if (p.type === 'channel' && ENABLE_UPSTREAM_WORKSPACE_CHANNELS) return;
      const collection = p.type === 'channel' ? 'channels' : 'documents';
      const key = JSON.stringify([
        scope.userId,
        scope.session,
        collection,
        p.id,
      ]);
      let watch = watches.get(key);
      // A source the server refused or retired stays closed; open a new one.
      if (watch?.source.readyState === EventSource.CLOSED) watch = undefined;
      if (!watch) {
        const source = new EventSource(
          `/dss/workspace/${collection}/${encodeURIComponent(p.id)}/discussion-events`
        );
        const refresh = () =>
          fireAndForget(refreshPrivateParent(p), 'workspace-discussion');
        source.onmessage = refresh;
        source.addEventListener('unavailable', () => {
          source.close();
          refresh();
        });
        watch = { source, users: 0 };
        watches.set(key, watch);
      }
      const current = watch;
      current.users++;
      onCleanup(() => {
        if (--current.users === 0) {
          current.source.close();
          if (watches.get(key) === current) watches.delete(key);
        }
      });
    });
  }
  useEntitySubscription(() => {
    const p = parent();
    if (
      import.meta.env.MODE === 'selfhost' &&
      (p.type === 'document' || !ENABLE_UPSTREAM_WORKSPACE_CHANNELS)
    )
      return undefined;
    return { entity_type: p.type, entity_id: p.id };
  }, invalidateParent);
}

// A document timeline and each opened reply thread share one subscription.
const watches = new Map<string, { source: EventSource; users: number }>();

async function refreshPrivateParent(parent: MessageParent) {
  // An in-flight *first* read has no cached data. Merely invalidating it
  // can reuse the earlier response and miss a post that just committed.
  await Promise.all(
    [
      messageKeys.messages,
      messageKeys.messagesByIds,
      messageKeys.threadReplies,
    ].map(async (key) => {
      const filter = { queryKey: [...key._def, parent] };
      await queryClient.cancelQueries(filter);
      await queryClient.invalidateQueries(filter);
    })
  );
}
