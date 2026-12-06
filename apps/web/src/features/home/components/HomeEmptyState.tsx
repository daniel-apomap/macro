import { DOCS_BASE } from '@app/constants/docs-links';
import { t } from '@app/lib/i18n';
import { type useAddInboxFlow, useEmailLinksStatus } from '@core/email-link';
import { fireAndForget } from '@core/util/fireAndForget';
import EmptyStateInboxTrayGraphic from '@design/empty-state-inbox-tray.svg';
import EmptyStateNoFilterMatchGraphic from '@design/empty-state-no-filter-match.svg';
import EmptyStateNoSearchMatchGraphic from '@design/empty-state-no-search-match.svg';
import { EmptyStatePanel, FilteredHiddenBanner } from '@ui';
import { Match, Switch } from 'solid-js';
import { useHomeView } from '../home-view-context';

export function HomeEmptyState(props: {
  onConnect: ReturnType<typeof useAddInboxFlow>;
}) {
  const { state, setFacets } = useHomeView();
  const emailActive = useEmailLinksStatus();
  const searchText = () => state.search.trim();
  const hasActiveFilters = () =>
    Object.values(state.facets).some((optionIds) => optionIds.length > 0);

  return (
    <Switch>
      <Match when={searchText()}>
        {(search) => (
          <EmptyStatePanel
            centered
            graphic={EmptyStateNoSearchMatchGraphic}
            title={t('searchResults.noResultsFor', { query: search() })}
            description={t('workspaceHome.noSearchMatchesDescription')}
            documentationUrl={`${DOCS_BASE}/product/search`}
          />
        )}
      </Match>

      <Match when={hasActiveFilters()}>
        <EmptyStatePanel
          centered
          graphic={EmptyStateNoFilterMatchGraphic}
          title={t('workspaceHome.noFilterMatches')}
          description={t('workspaceHome.noFilterMatchesDescription')}
        >
          <FilteredHiddenBanner
            hasHiddenItems={false}
            onClearFilters={() => setFacets({})}
          />
        </EmptyStatePanel>
      </Match>

      <Match when={!emailActive()}>
        <EmptyStatePanel
          graphic={EmptyStateInboxTrayGraphic}
          title={t('workspaceHome.welcomeHome')}
          description={t('workspaceHome.welcomeHomeDescription')}
          primaryAction={{
            label: t('workspaceHome.connectEmail'),
            onClick: () => fireAndForget(props.onConnect(), 'add-inbox'),
          }}
          documentationUrl={`${DOCS_BASE}/product/home`}
        />
      </Match>

      <Match when={state.tab === 'noise'}>
        <EmptyStatePanel
          graphic={EmptyStateInboxTrayGraphic}
          title={t('workspaceHome.noNoise')}
          description={
            <>
              {t('workspaceHome.noNoiseDescription')}
              <br />
              {t('workspaceHome.nothingToClear')}
            </>
          }
          documentationUrl={`${DOCS_BASE}/product/home`}
        />
      </Match>

      <Match when={true}>
        <EmptyStatePanel
          graphic={EmptyStateInboxTrayGraphic}
          title={t('workspaceHome.noActivity')}
          description={t('workspaceHome.noActivityDescription')}
          documentationUrl={`${DOCS_BASE}/product/home`}
        />
      </Match>
    </Switch>
  );
}
