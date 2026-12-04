/**
 * Insert ▸ Header & Footer (PowerPoint's Slide tab): date and time
 * (automatic in a chosen format, or fixed text), slide number, footer, and
 * "Don't show on title slide", with a preview of where they go. Apply changes
 * the selected slides; Apply to All changes every slide and the slides added
 * later.
 */

import { t } from '@app/lib/i18n';
import type { DeckOutline, SlideOutline } from '@core/pptx-engine/types';
import X from '@icon/system/regular/x.svg';
import { Button } from '@ui/components/Button';
import { Dialog } from '@ui/components/Dialog';
import { Input, inputClasses } from '@ui/components/Input';
import { For, type JSX } from 'solid-js';
import { createStore } from 'solid-js/store';
import {
  DATE_FORMATS,
  formatDate,
  type HeaderFooterForm,
  initialForm,
} from '../core/header-footer';

function Check(props: {
  label: string;
  checked: boolean;
  disabled?: boolean;
  testId: string;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label
      class="flex items-center gap-2 text-ink text-sm"
      classList={{ 'opacity-50': props.disabled }}
    >
      <input
        type="checkbox"
        class="size-3.5 accent-accent"
        checked={props.checked}
        disabled={props.disabled}
        data-testid={props.testId}
        onChange={(e) => props.onChange(e.currentTarget.checked)}
      />
      {props.label}
    </label>
  );
}

function Radio(props: {
  label: string;
  checked: boolean;
  disabled?: boolean;
  testId: string;
  onSelect: () => void;
}) {
  return (
    <label
      class="flex items-center gap-2 text-ink text-sm"
      classList={{ 'opacity-50': props.disabled }}
    >
      <input
        type="radio"
        name="pptx-hf-date-mode"
        class="size-3.5 accent-accent"
        checked={props.checked}
        disabled={props.disabled}
        data-testid={props.testId}
        onChange={() => props.onSelect()}
      />
      {props.label}
    </label>
  );
}

/**
 * A slide (paper white, as slides are) with the three elements where layouts
 * usually put them: dark when shown, outlined when not.
 */
function Preview(props: { form: HeaderFooterForm; aspect: number }) {
  const box = (on: boolean, style: JSX.CSSProperties) => (
    <span
      class="absolute h-[8%] border"
      classList={{
        'border-[#262626] bg-[#262626]': on,
        'border-[#a6a6a6] border-dashed bg-[white]': !on,
      }}
      style={style}
    />
  );
  return (
    <div
      class="relative w-full border border-edge bg-[white] shadow-sm"
      style={{ 'aspect-ratio': `${1 / props.aspect}` }}
      data-testid="pptx-hf-preview"
      aria-hidden="true"
    >
      <span class="absolute top-[12%] left-[8%] h-[14%] w-[84%] border border-[#bfbfbf]" />
      <span class="absolute top-[32%] left-[8%] h-[46%] w-[84%] border border-[#bfbfbf]" />
      {box(props.form.date, { left: '5%', bottom: '5%', width: '24%' })}
      {box(props.form.footer, { left: '33%', bottom: '5%', width: '34%' })}
      {box(props.form.slideNumber, {
        right: '5%',
        bottom: '5%',
        width: '12%',
      })}
    </div>
  );
}

export function HeaderFooterDialog(props: {
  deck: DeckOutline;
  /** The current slide (the dialog starts from what it shows). */
  slide: SlideOutline | undefined;
  /** How many slides Apply changes. */
  selectedCount: number;
  readonly: boolean;
  onApply: (form: HeaderFooterForm, all: boolean) => void;
  onClose: () => void;
}) {
  const now = new Date();
  const [form, setForm] = createStore<HeaderFooterForm>(
    initialForm(props.deck, props.slide, now)
  );
  const ro = () => props.readonly;
  const apply = (all: boolean) => {
    props.onApply({ ...form }, all);
    props.onClose();
  };

  return (
    <Dialog
      open
      aria-label={t('slidesEditor.headerFooter')}
      onOpenChange={(open) => !open && props.onClose()}
      class="w-[min(560px,94vw)]"
    >
      <div
        class="relative flex flex-col gap-3 p-4"
        data-testid="pptx-header-footer"
      >
        <h2 class="font-semibold text-ink text-sm">
          {t('slidesEditor.headerFooter')}
        </h2>
        <div class="flex border-edge-muted border-b text-xs">
          <span class="-mb-px border-accent border-b-2 px-2 pb-1.5 font-medium text-ink">
            {t('slidesEditor.slide')}
          </span>
        </div>
        <div class="flex flex-wrap gap-5 sm:flex-nowrap">
          <fieldset class="flex min-w-0 flex-1 flex-col gap-2">
            <legend class="mb-2 font-medium text-ink-muted text-xs">
              {t('slidesEditor.includeOnSlide')}
            </legend>
            <Check
              label={t('slidesEditor.dateAndTime')}
              checked={form.date}
              disabled={ro()}
              testId="pptx-hf-date"
              onChange={(v) => setForm('date', v)}
            />
            <div class="ml-5.5 flex flex-col gap-1.5">
              <Radio
                label={t('slidesEditor.updateAutomatically')}
                checked={form.dateMode === 'auto'}
                disabled={ro() || !form.date}
                testId="pptx-hf-date-auto"
                onSelect={() => setForm('dateMode', 'auto')}
              />
              <select
                class={inputClasses({
                  size: 'sm',
                  class: 'ml-5.5 w-[calc(100%-1.375rem)] text-sm',
                })}
                aria-label={t('slidesEditor.dateFormat')}
                data-testid="pptx-hf-date-format"
                disabled={ro() || !form.date || form.dateMode !== 'auto'}
                value={form.dateFormat}
                onChange={(e) =>
                  setForm(
                    'dateFormat',
                    e.currentTarget.value as HeaderFooterForm['dateFormat']
                  )
                }
              >
                <For each={DATE_FORMATS}>
                  {(format) => (
                    <option value={format}>{formatDate(format, now)}</option>
                  )}
                </For>
              </select>
              <Radio
                label={t('slidesEditor.fixed')}
                checked={form.dateMode === 'fixed'}
                disabled={ro() || !form.date}
                testId="pptx-hf-date-fixed"
                onSelect={() => setForm('dateMode', 'fixed')}
              />
              <Input
                size="sm"
                class="ml-5.5 w-[calc(100%-1.375rem)] text-sm"
                aria-label={t('slidesEditor.fixedDate')}
                data-testid="pptx-hf-date-fixed-text"
                disabled={ro() || !form.date || form.dateMode !== 'fixed'}
                value={form.dateText}
                onInput={(e) => setForm('dateText', e.currentTarget.value)}
              />
            </div>
            <Check
              label={t('slidesEditor.slideNumber')}
              checked={form.slideNumber}
              disabled={ro()}
              testId="pptx-hf-slide-number"
              onChange={(v) => setForm('slideNumber', v)}
            />
            <Check
              label={t('slidesEditor.footer')}
              checked={form.footer}
              disabled={ro()}
              testId="pptx-hf-footer"
              onChange={(v) => setForm('footer', v)}
            />
            <Input
              size="sm"
              class="ml-5.5 w-[calc(100%-1.375rem)] text-sm"
              aria-label={t('slidesEditor.footerText')}
              data-testid="pptx-hf-footer-text"
              disabled={ro() || !form.footer}
              value={form.footerText}
              onInput={(e) => setForm('footerText', e.currentTarget.value)}
            />
            <div class="mt-2">
              <Check
                label={t('slidesEditor.hideOnTitleSlide')}
                checked={form.notOnTitle}
                disabled={ro()}
                testId="pptx-hf-not-on-title"
                onChange={(v) => setForm('notOnTitle', v)}
              />
            </div>
          </fieldset>
          <div class="flex w-40 shrink-0 flex-col gap-2">
            <span class="font-medium text-ink-muted text-xs">
              {t('slidesEditor.preview')}
            </span>
            <Preview
              form={form}
              aspect={props.deck.height / props.deck.width}
            />
          </div>
        </div>
        <div class="flex items-center justify-end gap-2 pt-1">
          <Button size="sm" variant="ghost" onClick={props.onClose}>
            {t('common.cancel')}
          </Button>
          <Button
            size="sm"
            variant="secondary"
            data-testid="pptx-hf-apply"
            disabled={ro()}
            tooltip={
              props.selectedCount > 1
                ? t('slidesEditor.applySelected', {
                    count: props.selectedCount,
                  })
                : t('slidesEditor.applyCurrentSlide')
            }
            onClick={() => apply(false)}
          >
            {t('slidesEditor.apply')}
          </Button>
          <Button
            size="sm"
            variant="primary"
            data-testid="pptx-hf-apply-all"
            disabled={ro()}
            onClick={() => apply(true)}
          >
            {t('slidesEditor.applyAll')}
          </Button>
        </div>
        <Button
          aria-label={t('common.close')}
          tooltip={t('common.close')}
          size="icon-sm"
          variant="ghost"
          class="absolute top-3 right-3"
          onClick={props.onClose}
        >
          <X class="size-3.5 touch:size-6 shrink-0 pointer-events-none" />
        </Button>
      </div>
    </Dialog>
  );
}
