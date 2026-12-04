/**
 * Find and replace, floating over the slide: matches across the deck in
 * reading order, each shown selected in its shape when visited.
 */

import { t } from '@app/lib/i18n';
import { fireAndForget } from '@core/util/fireAndForget';
import CaretDown from '@icon/system/regular/caret-down.svg';
import CaretUp from '@icon/system/regular/caret-up.svg';
import X from '@icon/system/regular/x.svg';
import { Button } from '@ui/components/Button';
import { createMemo, createSignal, onMount, Show } from 'solid-js';
import {
  findInDeck,
  replaceAllOps,
  replaceOps,
  type TextMatch,
} from '../core/find';
import { cellBox, tableGeometry } from '../core/table';
import type { EditorCommands } from '../primitives/create-editor-commands';
import type { PresentationSession } from '../primitives/create-presentation-session';
import type { SlideEditor } from '../primitives/create-slide-editor';

export function FindReplace(props: {
  replace: boolean;
  readonly: boolean;
  session: PresentationSession;
  editor: SlideEditor;
  commands: EditorCommands;
  onReplaceMode: (replace: boolean) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = createSignal('');
  const [replacement, setReplacement] = createSignal('');
  const [matchCase, setMatchCase] = createSignal(false);
  const [wholeWord, setWholeWord] = createSignal(false);
  const [current, setCurrent] = createSignal(-1);
  let findInput!: HTMLInputElement;

  const matches = createMemo(() => {
    const deck = props.session.outline();
    return deck
      ? findInDeck(deck, query(), {
          matchCase: matchCase(),
          wholeWord: wholeWord(),
        })
      : [];
  });

  onMount(() => findInput.focus());

  /** Shows a match: its slide, its shape in text editing, the text selected. */
  async function reveal(match: TextMatch) {
    const { editor, session } = props;
    if (session.slideIndex() !== match.slideIndex)
      editor.goToSlide(match.slideIndex);
    const shape = editor.findShape(match.shape);
    if (!shape) return;
    if (match.cell) {
      const g = tableGeometry(shape);
      if (!g) return;
      await editor.startEditing(shape.id, undefined, {
        ref: match.cell,
        bounds: cellBox(shape, g, match.cell),
      });
    } else {
      await editor.startEditing(shape.id);
    }
    editor.selectText(
      { paragraph: match.paragraph, offset: match.start },
      { paragraph: match.paragraph, offset: match.end }
    );
    // Keep typing in the find field.
    findInput.focus();
  }

  /** The first match at or after the current slide, moving `direction`. */
  function step(direction: 1 | -1) {
    const list = matches();
    if (list.length === 0) return;
    let next = current() + direction;
    if (current() < 0) {
      const here = props.session.slideIndex();
      next =
        direction > 0
          ? Math.max(
              0,
              list.findIndex((m) => m.slideIndex >= here)
            )
          : list.length - 1;
    }
    next = (next + list.length) % list.length;
    setCurrent(next);
    fireAndForget(reveal(list[next]), 'pptx-editor');
  }

  async function replaceOne() {
    const list = matches();
    const at = current();
    const match = list[at];
    if (!match) {
      step(1);
      return;
    }
    props.editor.stopEditing();
    await props.session.apply(replaceOps(match, replacement()));
    // The next match now sits at the same index.
    const after = matches();
    if (after.length === 0) {
      setCurrent(-1);
      return;
    }
    const next = Math.min(at, after.length - 1);
    setCurrent(next);
    fireAndForget(reveal(after[next]), 'pptx-editor');
  }

  async function replaceAll() {
    const list = matches();
    if (list.length === 0) return;
    props.editor.stopEditing();
    await props.session.apply(replaceAllOps(list, replacement()));
    setCurrent(-1);
  }

  const onKeyDown = (e: KeyboardEvent) => {
    e.stopPropagation();
    if (e.key === 'Escape') {
      e.preventDefault();
      props.onClose();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      step(e.shiftKey ? -1 : 1);
    }
  };

  const toggleClass = (on: boolean) =>
    `h-6 rounded-md px-1.5 text-xs ${on ? 'bg-accent-bg text-accent' : 'text-ink-muted hover:bg-ink/5'}`;

  return (
    <div
      class="menu-surface absolute top-2 right-3 z-20 flex w-80 max-w-[calc(100%-1.5rem)] flex-col gap-1.5 p-2"
      data-testid="pptx-find"
      role="search"
      onKeyDown={onKeyDown}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div class="flex items-center gap-1">
        <input
          ref={findInput}
          data-testid="pptx-find-input"
          placeholder={t('editorControls.find')}
          aria-label={t('editorControls.find')}
          class="h-7 min-w-0 flex-1 rounded-md border border-edge-muted bg-input px-2 text-ink text-xs outline-none focus:border-accent"
          value={query()}
          onInput={(e) => {
            setQuery(e.currentTarget.value);
            setCurrent(-1);
          }}
        />
        <span
          class="max-w-24 text-right text-ink-muted text-xs tabular-nums"
          data-testid="pptx-find-count"
        >
          {query()
            ? matches().length === 0
              ? t('editorControls.noResults')
              : t('editorControls.currentOfTotal', {
                  current: current() < 0 ? '–' : current() + 1,
                  total: matches().length,
                })
            : ''}
        </span>
        <Button
          aria-label={t('editorControls.previousMatch')}
          tooltip={t('editorControls.previousMatch')}
          size="icon-xs"
          variant="ghost"
          onClick={() => step(-1)}
        >
          <CaretUp class="size-3 touch:size-6 shrink-0 pointer-events-none" />
        </Button>
        <Button
          aria-label={t('editorControls.nextMatch')}
          tooltip={t('editorControls.nextMatch')}
          size="icon-xs"
          variant="ghost"
          onClick={() => step(1)}
        >
          <CaretDown class="size-3 touch:size-6 shrink-0 pointer-events-none" />
        </Button>
        <Button
          aria-label={t('common.close')}
          tooltip={t('common.close')}
          size="icon-xs"
          variant="ghost"
          onClick={props.onClose}
        >
          <X class="size-3 touch:size-6 shrink-0 pointer-events-none" />
        </Button>
      </div>
      <Show when={props.replace && !props.readonly}>
        <div class="flex items-center gap-1">
          <input
            data-testid="pptx-replace-input"
            placeholder={t('editorControls.replaceWith')}
            aria-label={t('editorControls.replaceWith')}
            class="h-7 min-w-0 flex-1 rounded-md border border-edge-muted bg-input px-2 text-ink text-xs outline-none focus:border-accent"
            value={replacement()}
            onInput={(e) => setReplacement(e.currentTarget.value)}
          />
          <Button
            size="xs"
            variant="secondary"
            disabled={matches().length === 0}
            onClick={() => fireAndForget(replaceOne(), 'pptx-editor')}
          >
            {t('editorControls.replace')}
          </Button>
          <Button
            size="xs"
            variant="secondary"
            data-testid="pptx-replace-all"
            disabled={matches().length === 0}
            onClick={() => fireAndForget(replaceAll(), 'pptx-editor')}
          >
            {t('editorControls.replaceAll')}
          </Button>
        </div>
      </Show>
      <div class="flex items-center gap-1">
        <button
          type="button"
          class={toggleClass(matchCase())}
          aria-pressed={matchCase()}
          onClick={() => setMatchCase((v) => !v)}
        >
          {t('editorControls.matchCase')}
        </button>
        <button
          type="button"
          class={toggleClass(wholeWord())}
          aria-pressed={wholeWord()}
          onClick={() => setWholeWord((v) => !v)}
        >
          {t('slidesEditor.wholeWords')}
        </button>
        <span class="flex-1" />
        <Show when={!props.replace && !props.readonly}>
          <button
            type="button"
            class={toggleClass(false)}
            onClick={() => props.onReplaceMode(true)}
          >
            {t('slidesEditor.replaceMenu')}
          </button>
        </Show>
      </div>
    </div>
  );
}
