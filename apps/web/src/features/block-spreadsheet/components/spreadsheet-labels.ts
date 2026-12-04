import { formatLocale, t } from '@app/lib/i18n';
import type {
  TableColumnFilter,
  TableColumnType,
  TableTotalsFunction,
} from '@macro-inc/spreadsheet/sheet-tables';
import type { ChartTypeId } from '../core/chart-builder';

export function chartTypeLabel(type: ChartTypeId) {
  return t(`spreadsheetEditor.chart-${type}`);
}

export function tableColumnTypeLabel(type: TableColumnType) {
  switch (type) {
    case 'checkbox':
    case 'dropdown':
      return t(`spreadsheetEditor.${type}`);
    case 'text':
    case 'datetime':
    case 'person':
      return t(`spreadsheetEditor.column-${type}`);
    default:
      return t(`spreadsheetEditor.format-${type}`);
  }
}

export function tableTotalLabel(total: TableTotalsFunction) {
  return t(`spreadsheetEditor.summary-${total}`);
}

export function filterSummary(filter: TableColumnFilter) {
  const parts: string[] = [];
  if (filter.values) {
    parts.push(
      t('spreadsheetEditor.valueCount', {
        count: filter.values.length + (filter.blanks ? 1 : 0),
      })
    );
  }
  if (filter.condition) {
    const { operator, value = '', value2 = '' } = filter.condition;
    const condition = t(`spreadsheetEditor.filter-${operator}`);
    if (operator === 'empty' || operator === 'notEmpty') parts.push(condition);
    else if (operator === 'between' || operator === 'notBetween')
      parts.push(
        t('spreadsheetEditor.filterRange', { condition, value, value2 })
      );
    else parts.push(t('spreadsheetEditor.filterValue', { condition, value }));
  }
  return new Intl.ListFormat(formatLocale(), { type: 'unit' }).format(parts);
}
