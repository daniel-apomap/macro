import { t } from '@app/lib/i18n';
import EmptyStateCompaniesGraphic from '@design/empty-state-companies.svg';
import { EmptyStatePanel } from '@ui';
import { Match, Switch } from 'solid-js';
import {
  CrmListEmpty,
  CrmListError,
  CrmListSearchEmpty,
  CrmListSkeleton,
} from '../components/list-state';
import { useCrmContext } from '../context/crm-context';
import { useCrmWorkspace } from '../context/workspace-context';
import { useCurrentTeamQuery } from './use-crm';

export function CrmEmptyState(
  props: {
    filtered?: boolean;
    onClearFilters?: () => void;
    onClearPeopleSearch?: () => void;
    onEditList?: () => void;
  } = {}
) {
  const {
    host,
    activeTab,
    peopleVisibility,
    queryFilters,
    searchText,
    setSearchText,
    stageFilter,
    ownerFilter,
  } = useCrmWorkspace();
  const { openCreateCompany, openCreateContact } = useCrmContext();
  const peopleSearch = () => queryFilters.state.include.crmContactSearch;
  const teamQuery = useCurrentTeamQuery();
  const teamResolved = () => teamQuery.data !== undefined;
  const hasNoTeam = () => teamQuery.data === null;
  return (
    <Switch>
      <Match when={teamQuery.isError && !teamResolved()}>
        <CrmListError
          title={t('workspaceProfiles.crmSettingsLoadFailed')}
          onRetry={() => teamQuery.refetch()}
        />
      </Match>
      <Match when={!teamResolved()}>
        <CrmListSkeleton label={t('workspaceProfiles.crmLoading')} />
      </Match>
      <Match when={hasNoTeam()}>
        <EmptyStatePanel
          centered
          topSpacerClass="grow-[0.5] basis-0 mobile:basis-0"
          graphic={EmptyStateCompaniesGraphic}
          title={t('workspaceProfiles.crmJoinTeam')}
          description={t('workspaceProfiles.crmJoinTeamHelp')}
          primaryAction={{
            label: t('workspaceProfiles.crmOpenTeamSettings'),
            onClick: () => host.openTeamSettings(),
          }}
        />
      </Match>
      <Match when={activeTab() === 'people' && !!peopleSearch()}>
        <CrmListSearchEmpty
          title={
            peopleVisibility.showRemoved()
              ? t('workspaceProfiles.crmNoMatchingArchivedPeople')
              : t('workspaceProfiles.crmNoMatchingPeople')
          }
          description={t('workspaceProfiles.crmPeopleSearchHelp')}
          onClearSearch={props.onClearPeopleSearch}
        />
      </Match>
      <Match when={peopleVisibility.showRemoved()}>
        <CrmListEmpty
          title={
            activeTab() === 'people'
              ? t('workspaceProfiles.crmNoArchivedPeople')
              : t('workspaceProfiles.crmNoArchivedCompanies')
          }
        />
      </Match>
      <Match when={activeTab() === 'people' && props.filtered}>
        <CrmListEmpty
          filtered
          title={t('workspaceProfiles.crmNoFilteredPeople')}
          description={t('workspaceProfiles.crmPeopleFilterHelp')}
          action={
            props.onClearFilters
              ? {
                  label: t('viewMenus.clearFilters'),
                  onClick: props.onClearFilters,
                }
              : undefined
          }
        />
      </Match>
      <Match when={activeTab() === 'people'}>
        <CrmListEmpty
          title={t('workspaceProfiles.crmNoPeople')}
          description={t('workspaceProfiles.crmEmptyPeopleHelp')}
          action={{
            label: t('workspaceProfiles.crmAddPerson'),
            onClick: () => openCreateContact(),
          }}
        />
      </Match>
      <Match when={!!searchText().trim()}>
        <CrmListSearchEmpty
          title={t('workspaceProfiles.crmNoMatchingCompanies')}
          onClearSearch={() => setSearchText('')}
        />
      </Match>
      <Match
        when={
          (props.filtered && !activeTab()?.startsWith('list:')) ||
          stageFilter().length > 0 ||
          ownerFilter().length > 0
        }
      >
        <CrmListEmpty
          filtered
          title={t('workspaceProfiles.crmNoFilteredCompanies')}
          description={t('workspaceProfiles.crmCompanyFilterHelp')}
          action={
            props.onClearFilters
              ? {
                  label: t('viewMenus.clearFilters'),
                  onClick: props.onClearFilters,
                }
              : undefined
          }
        />
      </Match>
      <Match when={true}>
        <CrmListEmpty
          title={
            !activeTab() || activeTab() === 'active'
              ? t('workspaceProfiles.crmNoCustomers')
              : activeTab()?.startsWith('list:')
                ? t('workspaceProfiles.crmNoCompaniesInList')
                : t('workspaceProfiles.crmNoCompaniesInView')
          }
          description={
            !activeTab() || activeTab() === 'active'
              ? t('workspaceProfiles.crmEmptyCustomersHelp')
              : activeTab()?.startsWith('list:')
                ? t('workspaceProfiles.crmEmptyListHelp')
                : t('workspaceProfiles.crmEmptyViewHelp')
          }
          action={
            !activeTab() || activeTab() === 'active'
              ? { label: t('crm.addCompany'), onClick: openCreateCompany }
              : props.onEditList
                ? {
                    label: t('workspaceProfiles.crmEditList'),
                    onClick: props.onEditList,
                  }
                : undefined
          }
        />
      </Match>
    </Switch>
  );
}
