import { formatLocale, t } from '@app/lib/i18n';
import CaretDown from '@icon/system/regular/caret-down.svg';
import CaretUp from '@icon/system/regular/caret-up.svg';
import MagnifyingGlass from '@icon/system/regular/magnifying-glass.svg';
import Swap from '@icon/system/regular/swap.svg';
import TextAa from '@icon/system/regular/text-aa.svg';
import TextT from '@icon/system/regular/text-t.svg';
import X from '@icon/system/regular/x.svg';
import { InputGroup } from '@ui/components/InputGroup';
import { Toolbar } from '@ui/components/Toolbar';
import { createEffect, on, Show } from 'solid-js';

export type DocxFindBarProps = {
  query: string;
  replacement: string;
  matchCase: boolean;
  wholeWord: boolean;
  /** Matches found, and the one being looked at (0-based). */
  count: number;
  current: number | undefined;
  /** More matches exist than were counted. */
  truncated: boolean;
  /** How many matches the last replace all changed. */
  replaced: number | undefined;
  /** The replace field is showing. */
  replacing: boolean;
  canEdit: boolean;
  /** Bumps when the search field should take focus. */
  focusRequest: number;
  onQuery: (query: string) => void;
  onReplacement: (replacement: string) => void;
  onToggleMatchCase: () => void;
  onToggleWholeWord: () => void;
  onToggleReplace: () => void;
  onNext: () => void;
  onPrevious: () => void;
  onReplace: () => void;
  onReplaceAll: () => void;
  onClose: () => void;
};

/** Whether a key press is the platform's find shortcut (Mod+F). */
function isFindKey(event: KeyboardEvent) {
  return (event.metaKey || event.ctrlKey) && event.code === 'KeyF';
}

/** Find and replace over the pages: a search field with the match count,
 * case and whole-word options, and an optional replace field. */
export function DocxFindBar(props: DocxFindBarProps) {
  let search!: HTMLInputElement;

  createEffect(
    on(
      () => props.focusRequest,
      () => {
        search.focus();
        search.select();
      }
    )
  );

  const status = () => {
    if (props.replaced !== undefined && props.count === 0)
      return t('docxEditor.replaced', { count: props.replaced });
    if (!props.query) return '';
    if (!props.count) return t('editorControls.noResults');
    const formattedCount = props.count.toLocaleString(formatLocale());
    const total = props.truncated ? `${formattedCount}+` : formattedCount;
    return props.current === undefined
      ? total
      : t('editorControls.currentOfTotal', {
          current: props.current + 1,
          total,
        });
  };

  const replaceLabel = () =>
    props.replacing
      ? t('editorControls.hideReplace')
      : t('editorControls.replace');

  /** Keys shared by both fields. */
  function onKeyDown(event: KeyboardEvent, enter: (shift: boolean) => void) {
    if (event.key === 'Escape') {
      event.preventDefault();
      props.onClose();
    } else if (event.key === 'Enter' && !event.isComposing) {
      event.preventDefault();
      enter(event.shiftKey);
    } else if (isFindKey(event)) {
      event.preventDefault();
      search.focus();
      search.select();
    } else if ((event.metaKey || event.ctrlKey) && event.code === 'KeyG') {
      event.preventDefault();
      if (event.shiftKey) props.onPrevious();
      else props.onNext();
    }
  }

  return (
    <Toolbar
      size="icon-sm"
      orientation="vertical"
      aria-label={t('docxEditor.findInDocument')}
      class="w-[min(26rem,calc(100vw-2rem))] shadow-md"
      data-docx-find
    >
      <div class="flex items-center gap-1">
        <InputGroup size="sm" class="flex-1">
          <InputGroup.Addon>
            <MagnifyingGlass />
          </InputGroup.Addon>
          <InputGroup.Input
            ref={search}
            type="text"
            placeholder={t('docxEditor.findInDocument')}
            aria-label={t('docxEditor.findInDocument')}
            value={props.query}
            spellcheck={false}
            onInput={(event) => props.onQuery(event.currentTarget.value)}
            onKeyDown={(event) =>
              onKeyDown(event, (shift) =>
                shift ? props.onPrevious() : props.onNext()
              )
            }
            data-docx-find-query
          />
          <InputGroup.Addon align="inline-end">
            <span
              class="whitespace-nowrap text-xs text-ink-muted tabular-nums"
              aria-live="polite"
              data-docx-find-status
            >
              {status()}
            </span>
          </InputGroup.Addon>
        </InputGroup>
        <Toolbar.Button
          aria-label={t('editorControls.matchCase')}
          tooltip={t('editorControls.matchCase')}
          aria-pressed={props.matchCase}
          onClick={() => props.onToggleMatchCase()}
        >
          <TextAa class="size-4" />
        </Toolbar.Button>
        <Toolbar.Button
          aria-label={t('editorControls.wholeWord')}
          tooltip={t('editorControls.wholeWord')}
          aria-pressed={props.wholeWord}
          onClick={() => props.onToggleWholeWord()}
        >
          <TextT class="size-4" />
        </Toolbar.Button>
        <Toolbar.Button
          aria-label={t('editorControls.previousMatch')}
          tooltip={{
            content: t('editorControls.previousMatch'),
            shortcut: 'Shift+Enter',
          }}
          disabled={!props.count}
          onClick={() => props.onPrevious()}
        >
          <CaretUp class="size-4" />
        </Toolbar.Button>
        <Toolbar.Button
          aria-label={t('editorControls.nextMatch')}
          tooltip={{
            content: t('editorControls.nextMatch'),
            shortcut: 'Enter',
          }}
          disabled={!props.count}
          onClick={() => props.onNext()}
        >
          <CaretDown class="size-4" />
        </Toolbar.Button>
        <Show when={props.canEdit}>
          <Toolbar.Button
            aria-label={replaceLabel()}
            tooltip={replaceLabel()}
            aria-pressed={props.replacing}
            onClick={() => props.onToggleReplace()}
            data-docx-find-replace-toggle
          >
            <Swap class="size-4" />
          </Toolbar.Button>
        </Show>
        <Toolbar.Button
          aria-label={t('common.close')}
          tooltip={{ content: t('common.close'), shortcut: 'Escape' }}
          onClick={() => props.onClose()}
        >
          <X class="size-4" />
        </Toolbar.Button>
      </div>
      <Show when={props.canEdit && props.replacing}>
        <div class="flex items-center gap-1">
          <InputGroup size="sm" class="flex-1">
            <InputGroup.Input
              type="text"
              placeholder={t('editorControls.replaceWith')}
              aria-label={t('editorControls.replaceWith')}
              value={props.replacement}
              spellcheck={false}
              onInput={(event) =>
                props.onReplacement(event.currentTarget.value)
              }
              onKeyDown={(event) => onKeyDown(event, () => props.onReplace())}
              data-docx-find-replacement
            />
          </InputGroup>
          <Toolbar.Button
            size="sm"
            variant="secondary"
            disabled={props.current === undefined}
            onClick={() => props.onReplace()}
            data-docx-replace
          >
            {t('editorControls.replace')}
          </Toolbar.Button>
          <Toolbar.Button
            size="sm"
            variant="secondary"
            disabled={!props.count}
            onClick={() => props.onReplaceAll()}
            data-docx-replace-all
          >
            {t('editorControls.replaceAll')}
          </Toolbar.Button>
        </div>
      </Show>
    </Toolbar>
  );
}
