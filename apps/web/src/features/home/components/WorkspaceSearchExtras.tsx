import { EntityConversation } from '@core/messages/EntityConversation';
import { HighlightRender } from '@core/util/searchHighlight';
import type { UnifiedSearchResponseItem } from '@service-search/generated/models/unifiedSearchResponseItem';
import { createSignal, For, Show, Suspense } from 'solid-js';

export type WorkspaceSearchExtra = Extract<
  UnifiedSearchResponseItem,
  { type: 'project' | 'channel' | 'channelMessage' }
>;

type ConversationTarget = { channelId: string; messageId?: string };

function hitLabel(hit: WorkspaceSearchExtra) {
  switch (hit.type) {
    case 'project':
      return 'Folder';
    case 'channel':
      return 'Conversation';
    case 'channelMessage':
      return 'Message';
  }
}

export function WorkspaceSearchExtras(props: {
  rows: WorkspaceSearchExtra[];
  onOpenFolder: (id: string) => void;
}) {
  const [target, setTarget] = createSignal<ConversationTarget>();
  const activeTarget = () => {
    const selection = target();
    if (!selection) return;
    const visible = props.rows.some((hit) => {
      if (hit.type === 'project' || hit.channel_id !== selection.channelId)
        return false;
      const messageId =
        hit.type === 'channelMessage' ? hit.message_id : undefined;
      return messageId === selection.messageId;
    });
    if (visible) return selection;
  };

  function open(hit: WorkspaceSearchExtra) {
    if (hit.type === 'project') {
      props.onOpenFolder(hit.id);
      return;
    }
    setTarget({
      channelId: hit.channel_id,
      messageId: hit.type === 'channelMessage' ? hit.message_id : undefined,
    });
  }

  return (
    <>
      <ul class="divide-y divide-edge" aria-label="Folders and conversations">
        <For each={props.rows}>
          {(hit) => (
            <li>
              <button
                class="w-full rounded px-2 py-3 text-left hover:bg-hover"
                type="button"
                onClick={() => open(hit)}
              >
                <span class="block text-xs text-ink-muted">
                  {hitLabel(hit)}
                </span>
                <span class="block break-words">
                  {hit.type === 'project' ? (
                    hit.name
                  ) : (
                    <HighlightRender
                      text={
                        hit.type === 'channel'
                          ? (hit.highlight.name ?? 'Private conversation')
                          : (hit.highlight.content?.[0] ?? 'Open message')
                      }
                    />
                  )}
                </span>
              </button>
            </li>
          )}
        </For>
      </ul>
      <Show when={activeTarget()} keyed>
        {(selection) => (
          <section aria-label="Conversation from search">
            <button
              type="button"
              class="rounded border border-edge px-2 py-1 text-sm"
              onClick={() => setTarget(undefined)}
            >
              Close conversation
            </button>
            <Suspense fallback={<p role="status">Loading conversation…</p>}>
              <EntityConversation
                parent={{ type: 'channel', id: selection.channelId }}
                targetId={selection.messageId}
                canWrite
              />
            </Suspense>
          </section>
        )}
      </Show>
    </>
  );
}
