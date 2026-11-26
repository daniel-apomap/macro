import { toBaseRelative } from '@app/constants/routerBase';
import { getActiveMeetingPath, getMeetingPath } from '@channel/Call/call-link';
import { useIsAuthenticated } from '@core/context/user';
import { useLocation, useNavigate } from '@solidjs/router';
import { createMemo, Match, Show, Suspense, Switch } from 'solid-js';
import { parseMeetingRoute } from './core/meeting-navigation';
import { MeetingRouteContent } from './meeting-route';
import { NewMeetingRoute } from './new-meeting-route';
import { createMeetingNavigation } from './primitives/meeting-navigation';

/** One matched route keeps media/session ownership alive as its phase changes. */
export function MeetingRouter() {
  if (import.meta.env.MODE === 'selfhost') return <WorkspaceMeetingRouter />;
  return <MeetingRoutes />;
}

function WorkspaceMeetingRouter() {
  const authenticated = useIsAuthenticated();
  const location = useLocation();
  const navigate = useNavigate();
  return (
    <Show
      when={authenticated() === true}
      fallback={
        <main class="grid h-dvh place-content-center gap-4 text-center">
          <Show
            when={authenticated() === false}
            fallback={<p>Loading meeting…</p>}
          >
            <h1>Sign in to join this workspace meeting</h1>
            <button
              type="button"
              onClick={() =>
                navigate(
                  `/login?redirect=${encodeURIComponent(toBaseRelative(location.pathname))}`
                )
              }
            >
              Sign in
            </button>
          </Show>
        </main>
      }
    >
      <MeetingRoutes />
    </Show>
  );
}

function MeetingRoutes() {
  const location = useLocation();
  const navigate = useNavigate();
  const navigation = createMeetingNavigation({
    target: createMemo(() => parseMeetingRoute(location.pathname)),
    replace: (target) =>
      navigate(
        target.kind === 'active'
          ? getActiveMeetingPath(target.shareToken)
          : getMeetingPath(target.shareToken),
        { replace: true }
      ),
    returnToApp: (path) =>
      navigate(import.meta.env.MODE === 'selfhost' ? '/home' : path, {
        replace: true,
      }),
  });
  return (
    <Suspense fallback={<div class="p-6 text-ink-muted">Loading call…</div>}>
      <Show when={navigation.entry()} keyed>
        {(entry) => (
          <Switch>
            <Match when={entry.kind === 'new'}>
              <NewMeetingRoute
                onLeave={(path) => navigation.leave(entry, path)}
                onCallStateChange={(connected, shareToken) =>
                  navigation.setCallState(entry, connected, shareToken)
                }
              />
            </Match>
            <Match when={entry.kind === 'existing' ? entry : undefined}>
              {(existing) => (
                <MeetingRouteContent
                  onLeave={(path) => navigation.leave(entry, path)}
                  shareToken={existing().shareToken}
                  onCallStateChange={(connected) =>
                    navigation.setCallState(
                      entry,
                      connected,
                      existing().shareToken
                    )
                  }
                />
              )}
            </Match>
            <Match when={entry.kind === 'unavailable'}>
              <div class="p-6 text-ink-muted">This call is unavailable</div>
            </Match>
          </Switch>
        )}
      </Show>
    </Suspense>
  );
}
