import '@fontsource-variable/inter';
import '../../../src/index.css';
import { AnalyticsContextProvider } from '@app/lib/analytics/analytics-context';
import { UserContextProvider } from '@core/context/user';
import { enableUserInfoQuery } from '@core/context/user-info-gate';
import { isTouchDevice } from '@core/mobile/isTouchDevice';
import { fireAndForget } from '@core/util/fireAndForget';
import { queryClient } from '@queries/client';
import { QueryClientProvider } from '@tanstack/solid-query';
import { createSignal, Show } from 'solid-js';
import { render } from 'solid-js/web';
import type {
  FolderDraft,
  FolderSubmission,
} from '../../../src/features/drive-view/core/folder-composer';
import { CreateFolder } from '../../../src/features/drive-view/views/create-folder';
import { LanguageSettings } from '../../../src/features/settings/LanguageSettings';
import { macroLightTheme } from '../../../src/features/theme/themes/macro-light';
import { applyTheme } from '../../../src/features/theme/utils/themeUtils';
import { t } from '../../../src/lib/i18n/i18n';
import { useInterfaceLanguageSync } from '../../../src/lib/i18n/use-interface-language-sync';

const commands = {
  create: async () => 'fixture-folder',
  saveTags: async () => {},
  upload: async () => {},
};

function Fixture() {
  useInterfaceLanguageSync();
  const [draft, setDraft] = createSignal<FolderDraft | undefined>({
    name: '',
    files: [],
    tags: {},
  });
  const [created, setCreated] = createSignal<string>();

  function finish(submission: FolderSubmission) {
    setDraft(undefined);
    fireAndForget(
      submission.result.then((outcome) => {
        if (outcome.type === 'created') setCreated(outcome.name);
        else setDraft(outcome.draft);
      }),
      'pilot-fixture'
    );
  }

  return (
    <main class="mx-auto flex w-full max-w-2xl flex-col gap-6 p-4">
      <div class="@container">
        <LanguageSettings />
      </div>
      <Show when={draft()} keyed>
        {(initialDraft) => (
          <CreateFolder
            commands={commands}
            destination={t('nav.drive')}
            initialDraft={initialDraft}
            showUploads={!isTouchDevice()}
            onClose={() => setDraft(undefined)}
            onSubmit={finish}
          />
        )}
      </Show>
      <output data-testid="created-folder">{created()}</output>
    </main>
  );
}

document.documentElement.dataset.touchDevice = String(isTouchDevice());
applyTheme(macroLightTheme.id);
enableUserInfoQuery();

const root = document.getElementById('root');
if (root) {
  render(
    () => (
      <QueryClientProvider client={queryClient}>
        <UserContextProvider>
          <AnalyticsContextProvider>
            <Fixture />
          </AnalyticsContextProvider>
        </UserContextProvider>
      </QueryClientProvider>
    ),
    root
  );
}
