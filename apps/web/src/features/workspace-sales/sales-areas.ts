import { t } from '@app/lib/i18n';
import type { SalesPermissions } from '@app/lib/service-clients/service-sales/sales';
import ChartIcon from '@icon/system/regular/chart-bar.svg';
import FileIcon from '@icon/system/regular/file-text.svg';
import StackIcon from '@icon/system/regular/stack.svg';
import type { SalesTab } from './core/areas';
import type { FrameTab } from './views/sales-frame';

/** The sales areas a person may use, in sidebar order. */
export function salesAreas(
  may: SalesPermissions | undefined
): FrameTab<SalesTab>[] {
  const all: (FrameTab<SalesTab> & { isShown?: boolean })[] = [
    {
      value: 'quotes',
      label: t('sales.quotes'),
      icon: FileIcon,
      isShown: may?.quotes,
    },
    {
      value: 'forecast',
      label: t('forecast.title'),
      icon: ChartIcon,
      isShown: may?.forecast,
    },
    {
      value: 'catalog',
      label: t('settingsNav.tabSalesCatalog'),
      icon: StackIcon,
      isShown: may?.manage,
    },
  ];
  return all.filter((area) => area.isShown);
}
