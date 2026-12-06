import { SettingsSelect } from '@app/features/settings/components/settings-select';
import {
  SettingsCard,
  SettingsRow,
  SettingsSection,
} from '@app/features/settings/primitives';
import { formatLocale, t } from '@app/lib/i18n';
import PlayIcon from '@icon/system/regular/play.svg';
import { Button, Slider, ToggleSwitch } from '@ui';
import { For, Show } from 'solid-js';
import {
  NOTIFICATION_SOUND_CATEGORIES,
  type NotificationSoundCategoryId,
} from '../core/categories';
import type {
  NotificationSoundCategorySettings,
  NotificationSoundSettings,
} from '../core/settings';
import {
  type CallSoundId,
  isNotificationSoundId,
  NOTIFICATION_SOUNDS,
  type NotificationSoundId,
} from '../core/sounds';

const SOUND_OPTIONS = NOTIFICATION_SOUNDS.map((sound) => ({
  id: sound.id,
  get name() {
    return sound.label;
  },
}));

/** Sound settings for the Notifications page. */
export function NotificationSoundSection(props: {
  settings: NotificationSoundSettings;
  onEnabledChange: (enabled: boolean) => void;
  onCallSoundsEnabledChange: (enabled: boolean) => void;
  onVolumeChange: (volume: number) => void;
  onCategoryChange: (
    id: NotificationSoundCategoryId,
    change: Partial<NotificationSoundCategorySettings>
  ) => void;
  onPreview: (sound: NotificationSoundId | CallSoundId) => void;
}) {
  const volumePercent = () => Math.round(props.settings.volume * 100);
  const volumeLabel = () =>
    new Intl.NumberFormat(formatLocale(), { style: 'percent' }).format(
      volumePercent() / 100
    );

  return (
    <SettingsSection
      title={t('settingsNotifications.sounds')}
      description={t('settingsNotifications.soundsDescription')}
    >
      <SettingsCard>
        <SettingsRow
          label={t('settingsNotifications.notificationSounds')}
          description={t('settingsNotifications.notificationSoundsDescription')}
        >
          <ToggleSwitch
            size="md"
            label={t('settingsNotifications.notificationSounds')}
            labelClass="sr-only"
            checked={props.settings.enabled}
            onChange={props.onEnabledChange}
          />
        </SettingsRow>
        <SettingsRow
          stackOnNarrow
          label={t('settingsNotifications.callSounds')}
          description={t('settingsNotifications.callSoundsDescription')}
        >
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => props.onPreview('call-join')}
          >
            {t('settingsNotifications.previewJoin')}
          </Button>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => props.onPreview('call-leave')}
          >
            {t('settingsNotifications.previewLeave')}
          </Button>
          <ToggleSwitch
            size="md"
            label={t('settingsNotifications.callSounds')}
            labelClass="sr-only"
            checked={props.settings.callSoundsEnabled}
            onChange={props.onCallSoundsEnabledChange}
          />
        </SettingsRow>
        <Show when={props.settings.enabled || props.settings.callSoundsEnabled}>
          <SettingsRow stackOnNarrow label={t('settingsNotifications.volume')}>
            <Slider
              aria-label={t('settingsNotifications.volume')}
              class="w-full @[460px]:w-48"
              value={[volumePercent()]}
              minValue={0}
              maxValue={100}
              step={5}
              onChange={([percent]) => props.onVolumeChange(percent / 100)}
              onChangeEnd={() =>
                props.onPreview(
                  props.settings.enabled
                    ? props.settings.categories.mentions.sound
                    : 'call-join'
                )
              }
            >
              <Slider.Track>
                <Slider.Fill />
                <Slider.Thumb aria-valuetext={volumeLabel()}>
                  <Slider.Input
                    aria-label={t('settingsNotifications.volume')}
                  />
                </Slider.Thumb>
              </Slider.Track>
            </Slider>
            <span class="w-10 shrink-0 text-right text-sm tabular-nums text-ink-muted">
              {volumeLabel()}
            </span>
          </SettingsRow>
        </Show>
        <Show when={props.settings.enabled}>
          <For each={NOTIFICATION_SOUND_CATEGORIES}>
            {(category) => {
              const current = () => props.settings.categories[category.id];
              return (
                <SettingsRow
                  stackOnNarrow
                  label={category.label}
                  description={category.description}
                  muted={!current().enabled}
                >
                  <SettingsSelect
                    label={t('settingsNotifications.soundFor', {
                      category: category.label,
                    })}
                    class="min-w-0 w-32"
                    options={SOUND_OPTIONS}
                    value={current().sound}
                    onChange={(sound) => {
                      if (!isNotificationSoundId(sound)) return;
                      props.onCategoryChange(category.id, { sound });
                      props.onPreview(sound);
                    }}
                  />
                  <Button
                    variant="ghost"
                    size="icon-md"
                    aria-label={t('settingsNotifications.playSoundFor', {
                      category: category.label,
                    })}
                    tooltip={t('settingsNotifications.playSound')}
                    onClick={() => props.onPreview(current().sound)}
                  >
                    <PlayIcon class="size-4" />
                  </Button>
                  <ToggleSwitch
                    size="md"
                    label={category.label}
                    labelClass="sr-only"
                    checked={current().enabled}
                    onChange={(enabled) =>
                      props.onCategoryChange(category.id, { enabled })
                    }
                  />
                </SettingsRow>
              );
            }}
          </For>
        </Show>
      </SettingsCard>
    </SettingsSection>
  );
}
