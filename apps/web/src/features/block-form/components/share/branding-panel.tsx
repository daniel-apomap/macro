import { t } from '@app/lib/i18n';
import { fireAndForget } from '@core/util/fireAndForget';
import { openFilePicker } from '@core/util/upload';
import { Button, Input } from '@ui';
import { createSignal, type JSX, Show } from 'solid-js';
import { useFormContext } from '../../context/form-context';
import type { FormBranding } from '../../core/form-model';

const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];
const HEX_COLOR = /^#[0-9a-f]{6}$/i;

type BrandingPatch = Partial<FormBranding>;

export type BrandingSaveFailureKey =
  | 'formEditor.logoNotSaved'
  | 'formEditor.coverNotSaved'
  | 'formEditor.accentColorNotSaved';

/**
 * The logo, cover image and accent color the respond page shows, so a form
 * looks like part of its owner's business. Unset parts keep Macro's look.
 */
export function BrandingPanel(props: {
  branding: FormBranding;
  canEdit: boolean;
  pending: boolean;
  onChange: (
    patch: BrandingPatch,
    failure: BrandingSaveFailureKey
  ) => Promise<void>;
}) {
  const context = useFormContext();
  const [uploading, setUploading] = createSignal<'logo' | 'cover'>();
  const disabled = () => !props.canEdit || props.pending || !!uploading();

  function upload(part: 'logo' | 'cover') {
    openFilePicker(
      { acceptedMimeTypes: IMAGE_TYPES, multiple: false },
      async ([file]) => {
        if (!file) return;
        setUploading(part);
        const uploaded = await context.branding.uploadImage(file);
        if (uploaded.isErr()) {
          setUploading(undefined);
          context.notify.failure(
            t('formEditor.imageUploadFailed', {
              message: uploaded.error.message,
            })
          );
          return;
        }
        await props.onChange(
          part === 'logo'
            ? { logoFileId: uploaded.value }
            : { coverFileId: uploaded.value },
          part === 'logo'
            ? 'formEditor.logoNotSaved'
            : 'formEditor.coverNotSaved'
        );
        setUploading(undefined);
      }
    );
  }

  function changeAccent(value: string) {
    const accentColor = value.trim().toLowerCase();
    if (!accentColor) {
      if (props.branding.accentColor)
        fireAndForget(
          props.onChange(
            { accentColor: null },
            'formEditor.accentColorNotSaved'
          ),
          'form-branding'
        );
      return;
    }
    if (!HEX_COLOR.test(accentColor)) {
      context.notify.failure(t('formEditor.invalidColor'));
      return;
    }
    if (accentColor !== props.branding.accentColor)
      fireAndForget(
        props.onChange({ accentColor }, 'formEditor.accentColorNotSaved'),
        'form-branding'
      );
  }

  return (
    <div class="flex flex-col gap-4 rounded-xl border border-edge bg-surface p-4">
      <div class="flex flex-col gap-0.5">
        <h3 class="text-sm font-semibold text-ink">
          {t('formEditor.branding')}
        </h3>
        <p class="text-xs text-ink-muted">{t('formEditor.brandingHint')}</p>
      </div>
      <BrandingRow
        label={t('formEditor.logo')}
        hint={t('formEditor.logoHint')}
        preview={
          <Show when={props.branding.logoFileId}>
            {(logo) => (
              <img
                src={context.branding.imageUrl(logo(), 'small')}
                alt={t('formEditor.logo')}
                class="size-full object-contain"
              />
            )}
          </Show>
        }
      >
        <ImageActions
          part="logo"
          set={!!props.branding.logoFileId}
          uploading={uploading() === 'logo'}
          disabled={disabled()}
          onUpload={() => upload('logo')}
          onRemove={() =>
            fireAndForget(
              props.onChange({ logoFileId: null }, 'formEditor.logoNotSaved'),
              'form-branding'
            )
          }
        />
      </BrandingRow>
      <BrandingRow
        label={t('formEditor.coverImage')}
        hint={t('formEditor.coverImageHint')}
        preview={
          <Show when={props.branding.coverFileId}>
            {(cover) => (
              <img
                src={context.branding.imageUrl(cover(), 'small')}
                alt={t('formEditor.coverImageAlt')}
                class="size-full object-cover"
              />
            )}
          </Show>
        }
      >
        <ImageActions
          part="cover"
          set={!!props.branding.coverFileId}
          uploading={uploading() === 'cover'}
          disabled={disabled()}
          onUpload={() => upload('cover')}
          onRemove={() =>
            fireAndForget(
              props.onChange({ coverFileId: null }, 'formEditor.coverNotSaved'),
              'form-branding'
            )
          }
        />
      </BrandingRow>
      <BrandingRow
        label={t('formEditor.accentColor')}
        hint={t('formEditor.accentColorHint')}
        preview={
          <input
            type="color"
            aria-label={t('formEditor.chooseAccentColor')}
            value={props.branding.accentColor ?? '#000000'}
            disabled={disabled()}
            class="size-full border-0 bg-transparent p-0"
            onChange={(event) => changeAccent(event.currentTarget.value)}
          />
        }
      >
        <Input
          aria-label={t('formEditor.accentColor')}
          class="w-28"
          value={props.branding.accentColor ?? ''}
          placeholder={t('formEditor.defaultColor')}
          maxlength={7}
          disabled={disabled()}
          onChange={(event) => changeAccent(event.currentTarget.value)}
        />
        <Show when={props.branding.accentColor}>
          <Button
            variant="ghost"
            size="sm"
            disabled={disabled()}
            onClick={() =>
              fireAndForget(
                props.onChange(
                  { accentColor: null },
                  'formEditor.accentColorNotSaved'
                ),
                'form-branding'
              )
            }
          >
            {t('formEditor.resetColor')}
          </Button>
        </Show>
      </BrandingRow>
      <Show when={!props.canEdit}>
        <p class="text-xs text-ink-muted">
          {t('formEditor.brandingEditorsOnly')}
        </p>
      </Show>
    </div>
  );
}

function BrandingRow(props: {
  label: string;
  hint: string;
  preview: JSX.Element;
  children: JSX.Element;
}) {
  return (
    <div class="flex flex-wrap items-center gap-3">
      <div class="flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-md border border-edge-muted bg-input">
        {props.preview}
      </div>
      <div class="flex min-w-0 flex-1 flex-col">
        <span class="text-sm font-medium text-ink">{props.label}</span>
        <span class="text-xs text-ink-muted">{props.hint}</span>
      </div>
      <div class="flex items-center gap-2">{props.children}</div>
    </div>
  );
}

function ImageActions(props: {
  part: 'logo' | 'cover';
  set: boolean;
  uploading: boolean;
  disabled: boolean;
  onUpload: () => void;
  onRemove: () => void;
}) {
  const uploadLabel = () => {
    if (props.part === 'logo')
      return props.set
        ? t('formEditor.replaceLogo')
        : t('formEditor.uploadLogo');
    return props.set
      ? t('formEditor.replaceCover')
      : t('formEditor.uploadCover');
  };
  return (
    <>
      <Button
        variant="secondary"
        size="sm"
        disabled={props.disabled}
        aria-busy={props.uploading}
        aria-label={uploadLabel()}
        onClick={props.onUpload}
      >
        <Show
          when={props.uploading}
          fallback={
            props.set
              ? t('formEditor.replaceImage')
              : t('formEditor.uploadImage')
          }
        >
          {t('formEditor.uploadingImage')}
        </Show>
      </Button>
      <Show when={props.set}>
        <Button
          variant="ghost"
          size="sm"
          disabled={props.disabled}
          aria-label={
            props.part === 'logo'
              ? t('formEditor.removeLogo')
              : t('formEditor.removeCover')
          }
          onClick={props.onRemove}
        >
          {t('formEditor.remove')}
        </Button>
      </Show>
    </>
  );
}
