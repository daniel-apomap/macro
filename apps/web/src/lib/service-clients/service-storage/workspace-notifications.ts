import { dssFetch } from './client';

const path = '/workspace/notifications';

export function listWorkspaceNotifications(
  before: string | undefined,
  signal: AbortSignal
) {
  const query = before ? `?before=${encodeURIComponent(before)}` : '';
  return dssFetch<Record<string, unknown>>(`${path}${query}`, { signal });
}

export function dismissWorkspaceNotification(eventId: string) {
  return dssFetch(`${path}/${encodeURIComponent(eventId)}`, {
    method: 'DELETE',
  });
}
