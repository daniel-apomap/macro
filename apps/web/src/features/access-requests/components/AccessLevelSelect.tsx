import { t } from '@app/lib/i18n';
import CaretDownIcon from '@icon/system/regular/caret-down.svg';
import { Dropdown } from '@ui';
import { For } from 'solid-js';
import type { AccessLevel } from '../core/types';

export function accessLevelLabel(level: AccessLevel): string {
  switch (level) {
    case 'owner':
      return t('teamMembers.owner');
    case 'edit':
      return t('workspaceDrive.shareEdit');
    case 'comment':
      return t('workspaceDrive.shareComment');
    case 'view':
      return t('workspaceDrive.shareView');
  }
}

export function AccessLevelSelect(props: {
  value: AccessLevel;
  levels: readonly AccessLevel[];
  disabled?: boolean;
  label: string;
  onChange(level: AccessLevel): void;
}) {
  return (
    <Dropdown>
      <Dropdown.Trigger
        variant="secondary"
        disabled={props.disabled}
        aria-label={props.label}
      >
        {accessLevelLabel(props.value)}
        <CaretDownIcon class="size-3.5" aria-hidden="true" />
      </Dropdown.Trigger>
      <Dropdown.Content portalScope="local">
        <Dropdown.Group>
          <For each={props.levels}>
            {(level) => (
              <Dropdown.Item onSelect={() => props.onChange(level)}>
                {accessLevelLabel(level)}
              </Dropdown.Item>
            )}
          </For>
        </Dropdown.Group>
      </Dropdown.Content>
    </Dropdown>
  );
}
