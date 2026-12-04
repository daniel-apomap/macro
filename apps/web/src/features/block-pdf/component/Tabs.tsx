import { t } from '@app/lib/i18n';
import type { TabInfo } from '@block-pdf/primitives/pdf-tabs';
import { useCurrentPageNumber } from '@block-pdf/signal/pdfViewer';
import {
  MAX_TAB_COUNT,
  useCreateTab,
  useDeleteTab,
  useNavigateToTab,
} from '@block-pdf/signal/tab';
import PlusIcon from '@icon/system/regular/plus.svg';
import XIcon from '@icon/system/regular/x.svg';
import { For, Show } from 'solid-js';
import { usePdfDocument } from '../context/pdf-document-context';
import { usePdfViewer } from '../context/pdf-viewer-context';

interface IInternalTabProps {
  label: TabInfo['label'];
  id: number;
  tabCount: number;
  clickHandler: () => void;
  deleteTab: () => void;
}

function Tab(props: IInternalTabProps) {
  const activeTabId = usePdfDocument().tabs.activeId;
  const currentPageNumber = useCurrentPageNumber();

  const active = () => props.id === activeTabId();

  const label = () => {
    const value = active() ? currentPageNumber() : props.label;
    return typeof value === 'number'
      ? t('pdfEditor.page', { page: value })
      : value;
  };

  return (
    <div
      class="border flex justify-between items-center px-2 py-0.5 border-edge rounded-lg mr-1 shrink hover:bg-hover hover-transition-bg"
      classList={{ 'bg-active': active() }}
      onClick={props.clickHandler}
    >
      <button
        type="button"
        class="truncate text-sm font-medium"
        aria-current={active() ? 'page' : undefined}
      >
        {label()}
      </button>
      <Show when={props.tabCount > 1}>
        <button
          type="button"
          class="text-ink-muted shrink-0 ml-3 hover:bg-hover hover-transition-bg p-0.5 rounded"
          aria-label={t('tabs.closeTab')}
          onClick={(e) => {
            e.stopPropagation();
            props.deleteTab();
          }}
        >
          <XIcon width={12} height={12} />
        </button>
      </Show>
    </div>
  );
}

export function Tabs() {
  const pdf = usePdfDocument();
  const tabs = pdf.tabs.items;
  const viewerHasVisiblePages = usePdfViewer().root.hasVisiblePages;
  const createTab = useCreateTab();
  const deleteTab = useDeleteTab();
  const navigate = useNavigateToTab();
  return (
    <Show when={viewerHasVisiblePages()}>
      <div class="w-full h-7 rounded-full flex px-1.5 shrink items-center">
        <For each={tabs}>
          {(tab) => (
            <Tab
              label={tab.label}
              id={tab.id}
              tabCount={pdf.tabs.count()}
              clickHandler={() => navigate(tab.id)}
              deleteTab={() => deleteTab(tab.id)}
            />
          )}
        </For>
        <Show when={pdf.tabs.count() < MAX_TAB_COUNT}>
          <button
            type="button"
            aria-label={t('tabs.newTab')}
            onClick={() => createTab()}
            class="shrink-0 p-2 aspect-square rounded-lg flex items-center justify-center hover:bg-hover hover-transition-bg"
          >
            <PlusIcon width={16} height={16} class="text-ink-muted" />
          </button>
        </Show>
      </div>
    </Show>
  );
}
