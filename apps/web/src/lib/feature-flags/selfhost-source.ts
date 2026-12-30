import { createSignal } from 'solid-js';
import type { FlagKey } from './declared';
import type { FeatureFlagSource } from './source';

/**
 * Feature flags of a self-hosted build, which reaches neither PostHog nor
 * flagPig: the installation's choices in `.env.selfhost`, over which a
 * workspace admin sets some at runtime (Settings → Features).
 */

/** The build variable of a flag: `enable-gantt` is `VITE_ENABLE_GANTT`. */
function flagVariable(key: FlagKey): string {
  return `VITE_${key.toUpperCase().replaceAll('-', '_')}`;
}

/** The value this build gives a flag; one without a choice is off. */
export function selfhostBuildValue(key: FlagKey): boolean {
  return import.meta.env[flagVariable(key)] === 'true';
}

const [workspaceValues, setWorkspaceValues] = createSignal<
  ReadonlyMap<FlagKey, boolean>
>(new Map());

/** Replaces the values the workspace sets over the build's. */
export function setSelfhostWorkspaceValues(
  values: ReadonlyMap<FlagKey, boolean>
) {
  setWorkspaceValues(values);
}

export function createSelfhostFlagSource(): FeatureFlagSource {
  const read = (key: FlagKey) =>
    workspaceValues().get(key) ?? selfhostBuildValue(key);
  return {
    read,
    peek: read,
    payload: () => undefined,
    loaded: () => true,
    unreachable: () => false,
    subscribe: () => () => {},
  };
}
