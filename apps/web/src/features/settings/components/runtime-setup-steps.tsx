import { t } from '@app/lib/i18n';
import ArrowUpRightIcon from '@icon/system/regular/arrow-up-right.svg';
import { cn } from '@ui';
import type { JSX } from 'solid-js';

/** One numbered step in a connection guide; steps share a connecting rail. */
export function SetupStep(props: {
  number: number;
  title: string;
  children: JSX.Element;
}) {
  return (
    <li class="relative grid grid-cols-[1.75rem_minmax(0,1fr)] gap-3 pb-7 last:pb-0 before:absolute before:top-9 before:bottom-2 before:left-[13px] before:w-px before:bg-edge-muted last:before:hidden">
      <span
        aria-hidden="true"
        class="flex size-7 items-center justify-center rounded-full border border-edge-muted text-xs font-medium text-ink-muted"
      >
        {props.number}
      </span>
      <div class="min-w-0 pt-0.5">
        <h2 class="text-sm font-medium text-ink">{props.title}</h2>
        <div class="mt-2 flex flex-col gap-3 text-sm leading-relaxed text-ink-muted">
          {props.children}
        </div>
      </div>
    </li>
  );
}

/** An external link out of a setup step, e.g. to download or a dashboard. */
export function SetupLink(props: { href: string; children: JSX.Element }) {
  return (
    <a
      href={props.href}
      target="_blank"
      rel="noopener noreferrer"
      class="inline-flex w-fit items-center gap-1.5 rounded-lg border border-edge-muted px-3 py-2 text-xs font-medium text-ink hover:bg-ink/5 focus-visible:outline-accent"
    >
      {props.children} <ArrowUpRightIcon aria-hidden="true" class="size-3.5" />
    </a>
  );
}

/** The bordered box around a guide's input, matching the pairing-code field. */
export function SetupField(props: { class?: string; children: JSX.Element }) {
  return (
    <div
      class={cn(
        'flex min-w-0 items-center gap-2 rounded-lg border border-edge-muted bg-ink/[0.025] px-3 py-2 transition-colors focus-within:border-accent',
        props.class
      )}
    >
      {props.children}
    </div>
  );
}

const INSTALL_SCRIPT_BASE =
  'https://raw.githubusercontent.com/macro-inc/macro/main/crates/ai/teammates/macrod/install';

/** A shell command to type, behind its prompt; long commands wrap. */
function SetupCommand(props: { prompt: string; command: string }) {
  return (
    <div class="flex gap-2 rounded-lg border border-edge-muted bg-ink/[0.025] px-3 py-2 font-mono text-sm text-ink">
      <span aria-hidden="true" class="select-none text-ink-extra-muted">
        {props.prompt}
      </span>
      <code class="min-w-0 [overflow-wrap:anywhere]">{props.command}</code>
    </div>
  );
}

/** Installation instructions surrounding the live pairing-code form. */
export function RuntimeSetupSteps(props: { children: JSX.Element }) {
  return (
    <ol
      aria-label={t('settingsAgentManagement.machineSetup')}
      class="list-none"
    >
      <SetupStep number={1} title={t('settingsAgentManagement.installMacrod')}>
        <p>{t('settingsAgentManagement.terminalCommand')}</p>
        <SetupCommand
          prompt="$"
          command={`curl -fsSL ${INSTALL_SCRIPT_BASE}/install.sh | sh`}
        />
        <p>{t('settingsAgentManagement.powerShellCommand')}</p>
        <SetupCommand
          prompt=">"
          command={`irm ${INSTALL_SCRIPT_BASE}/install.ps1 | iex`}
        />
        <p>{t('settingsAgentManagement.updateMacrod')}</p>
      </SetupStep>
      <SetupStep number={2} title={t('settingsAgentManagement.runMacrod')}>
        <p>{t('settingsAgentManagement.startCommand')}</p>
        <SetupCommand prompt="$" command="macrod" />
        <p>
          {t('settingsAgentManagement.runQuickstart', {
            action: 'Create and pair',
          })}
        </p>
      </SetupStep>
      <SetupStep
        number={3}
        title={t('settingsAgentManagement.enterPairingCode')}
      >
        <p>{t('settingsAgentManagement.terminalPairingCode')}</p>
        {props.children}
      </SetupStep>
    </ol>
  );
}
