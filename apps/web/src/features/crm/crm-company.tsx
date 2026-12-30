import type { ComponentProps } from 'solid-js';
import { useSeesCompanySales } from '../workspace-sales/company-sales';
import { RecordTabs } from './components/record-tabs';
import { CrmProvider } from './context/crm-context';
import { type CompanySection, companySections } from './core/record';
import { createAppCrmContext } from './crm-adapter';
import { Company as View } from './views/company-detail';
import { CompanyRecordActions as RecordActions } from './views/record-actions';
import { useRecordTabKeys } from './views/record-tab-keys';

export type { CompanySection } from './core/record';

export function Company(props: ComponentProps<typeof View>) {
  return (
    <CrmProvider value={createAppCrmContext()}>
      <View {...props} />
    </CrmProvider>
  );
}

/** The company's section tabs, for a host's top bar. */
export function CompanyTabs(props: {
  value: CompanySection;
  onChange: (section: CompanySection) => void;
  compact?: boolean;
}) {
  const seesSales = useSeesCompanySales();
  const sections = () => companySections(seesSales());
  const tabsRef = useRecordTabKeys({
    sections,
    value: () => props.value,
    onChange: (section) => props.onChange(section),
  });
  return <RecordTabs sections={sections()} tabsRef={tabsRef} {...props} />;
}

/** The record's actions and Share, for a host's top bar. */
export function CompanyRecordActions(
  props: ComponentProps<typeof RecordActions>
) {
  return (
    <CrmProvider value={createAppCrmContext()}>
      <RecordActions {...props} />
    </CrmProvider>
  );
}
