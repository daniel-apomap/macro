import { ViewShell, ViewSidebar } from '@app/components/view-shell';
import { ViewShellReturnToListContext } from '@app/components/view-shell/view-shell-context';
import { t } from '@app/lib/i18n';
import { cn } from '@ui';
import {
  type Component,
  children,
  For,
  type JSX,
  type ParentProps,
  Show,
} from 'solid-js';

export type FrameTab<T extends string> = {
  value: T;
  label: string;
  icon: Component<{ class?: string }>;
  count?: number;
};

/** A workspace with its areas on the left, like Macro's other ones. */
export function SalesFrame<T extends string>(
  props: ParentProps<{
    id: string;
    title: string;
    tabs: FrameTab<T>[];
    tab: T | undefined;
    onTab: (tab: T) => void;
  }>
) {
  return (
    <ViewShell.Root
      asidePreferenceKey={props.id}
      resizable
      main={{ preferredWidth: 720 }}
    >
      <ViewShell.Aside>
        <ViewSidebar.Root
          reorderId={props.id}
          aria-label={t('sales.areasOf', { name: props.title })}
        >
          <ViewSidebar.Header>
            <div class="flex min-w-0 items-center gap-1">
              <ViewSidebar.CloseButton />
              <ViewSidebar.Title>{props.title}</ViewSidebar.Title>
            </div>
          </ViewSidebar.Header>
          <ViewSidebar.Content>
            <ViewSidebar.Section id="areas" label={props.title} headerless>
              <ViewSidebar.Nav aria-label={props.title}>
                <For each={props.tabs}>
                  {(item) => (
                    <ViewSidebar.Item
                      active={props.tab === item.value}
                      onClick={() => props.onTab(item.value)}
                    >
                      <ViewSidebar.Icon>
                        <item.icon class="size-4" />
                      </ViewSidebar.Icon>
                      <span class="min-w-0 flex-1 truncate text-left">
                        {item.label}
                      </span>
                      {item.count ? (
                        <span class="text-xs tabular-nums text-ink/60">
                          {item.count}
                        </span>
                      ) : undefined}
                    </ViewSidebar.Item>
                  )}
                </For>
              </ViewSidebar.Nav>
            </ViewSidebar.Section>
          </ViewSidebar.Content>
        </ViewSidebar.Root>
      </ViewShell.Aside>
      <ViewShell.Main class="flex min-h-0 flex-col">
        {props.children}
      </ViewShell.Main>
    </ViewShell.Root>
  );
}

export function SalesTopBar(props: {
  title: JSX.Element;
  titleClass?: string;
  /** Leads back to the list this was opened from. */
  onBack?: () => void;
  actions?: JSX.Element;
}) {
  // Asking whether there are any would otherwise create them a second time.
  const actions = children(() => props.actions);
  return (
    <ViewShellReturnToListContext.Provider value={() => props.onBack}>
      <ViewShell.TopBar
        touch
        class="not-touch:border-b not-touch:border-edge-muted"
      >
        <ViewShell.TopBarTitle
          class={cn('text-sm font-medium touch:px-3', props.titleClass)}
        >
          {props.title}
        </ViewShell.TopBarTitle>
        <Show when={actions()}>
          <ViewShell.TopBarActions class="not-touch:gap-2">
            <div class="flex items-center gap-2 touch:gap-1">{actions()}</div>
          </ViewShell.TopBarActions>
        </Show>
      </ViewShell.TopBar>
    </ViewShellReturnToListContext.Provider>
  );
}

/** What scrolls below the top bar, clear of the bars that float on touch. */
export function SalesContent(props: ParentProps<{ class?: string }>) {
  return (
    <div
      class={cn(
        'min-h-0 flex-1 overflow-y-auto touch:pt-(--mobile-content-inset-top) touch:pb-(--mobile-content-inset-bottom)',
        props.class
      )}
    >
      {props.children}
    </div>
  );
}
