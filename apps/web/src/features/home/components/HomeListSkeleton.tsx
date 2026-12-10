import { SoupListSkeleton } from '@app/features/next-soup/soup-view/soup-list-skeleton';
import { t } from '@app/lib/i18n';

/** Home's soup rows; a date-group header when grouped, three rows for more. */
export function HomeListSkeleton(props: {
  grouped?: boolean;
  loadingMore?: boolean;
}) {
  return (
    <SoupListSkeleton
      label={t(
        props.loadingMore
          ? 'workspaceHome.loadingMore'
          : 'workspaceHome.loading'
      )}
      count={props.loadingMore ? 3 : undefined}
      grouped={props.grouped && !props.loadingMore}
    />
  );
}
