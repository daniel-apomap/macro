import { ViewSkeleton } from '@app/components/view-shell/ViewSkeleton';
import { t } from '@app/lib/i18n';
import { Skeleton } from '@ui';

function WorkspaceSkeleton(props: { id: string; title: string }) {
  return (
    <ViewSkeleton.Root
      asidePreferenceKey={props.id}
      main={{ preferredWidth: 720 }}
    >
      <ViewSkeleton.Sidebar title={props.title} />
      <ViewSkeleton.Main>
        <Skeleton.Section
          label={t('sales.loading')}
          count={6}
          class="gap-3 p-6"
        />
      </ViewSkeleton.Main>
    </ViewSkeleton.Root>
  );
}

/** Quotes, the forecast and prices while their code loads. */
export function SalesViewSkeleton() {
  return <WorkspaceSkeleton id="sales" title={t('sales.title')} />;
}

/** Stock while its code loads. */
export function StockViewSkeleton() {
  return <WorkspaceSkeleton id="stock" title={t('stock.title')} />;
}
