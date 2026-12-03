import { CURSOR_BOT_ID } from '@core/constant/cursorAgent';
import { useAgentsQuery } from '@queries/agents/agents';
import { useAgentModelsQuery } from '@queries/agents/models';
import { useCursorApiKeyStatusQuery } from '@queries/auth/cursor-api-key';
import { useRunnableHarnessDirectoryQuery } from '@queries/harnesses/harnesses';
import { type Accessor, createMemo } from 'solid-js';
import { buildAgentRoster, type RosterAgent } from '../core/roster';

export type AgentRosterSource = {
  /** Every agent and coder the caller can see, first-party ones first. */
  roster: Accessor<RosterAgent[]>;
  /** The saved agents are still on their first load. */
  loading: Accessor<boolean>;
  /** Runtime or Cursor connection status is not known yet. */
  availabilityLoading: Accessor<boolean>;
  /** The saved agents failed to load; the first-party ones are still listed. */
  error: Accessor<boolean>;
  cursorConnected: Accessor<boolean>;
};

/**
 * Joins the saved agents, the registered macrod runtimes, and the Cursor
 * connection into one roster. Model defaults for the first-party personas
 * come from model discovery, so their pills can name what they will run on.
 */
export function createAgentRosterSource(): AgentRosterSource {
  const agentsQuery = useAgentsQuery();
  const harnessesQuery = useRunnableHarnessDirectoryQuery();
  const cursorStatus = useCursorApiKeyStatusQuery();
  const cursorConnected = () =>
    cursorStatus.isSuccess ? cursorStatus.data.registered : false;
  const cursorNeedsConnection = () =>
    cursorStatus.isSuccess &&
    !cursorStatus.isPlaceholderData &&
    !cursorStatus.data.registered;
  const macroDefaults = useAgentModelsQuery(() => ({ harness: 'in-memory' }));
  const cursorDefaults = useAgentModelsQuery(
    () => ({ harness: 'cursor' }),
    cursorConnected
  );

  const agents = () => (agentsQuery.isSuccess ? agentsQuery.data : []);
  const roster = createMemo(() => {
    const everyone = buildAgentRoster({
      agents: agents(),
      runtimes: harnessesQuery.isSuccess ? harnessesQuery.data : [],
      cursorConnected: cursorConnected(),
      cursorNeedsConnection: cursorNeedsConnection(),
      macroDefaultModel: macroDefaults.isSuccess
        ? (macroDefaults.data.currentModel ?? undefined)
        : undefined,
      cursorDefaultModel: cursorStatus.isSuccess
        ? (cursorStatus.data.defaultModelId ??
          (cursorDefaults.isSuccess
            ? (cursorDefaults.data.currentModel ?? undefined)
            : undefined))
        : undefined,
    });

    // A self-hosted workspace has no Cursor integration.
    if (import.meta.env.MODE !== 'selfhost') return everyone;
    return everyone.filter((agent) => agent.id !== CURSOR_BOT_ID);
  });

  return {
    roster,
    loading: () => agentsQuery.isPending,
    // The self-hosted build never asks for the Cursor status, so its
    // placeholder never settles there.
    availabilityLoading: () =>
      harnessesQuery.isPending ||
      (import.meta.env.MODE !== 'selfhost' && cursorStatus.isPlaceholderData),
    error: () => agentsQuery.isError,
    cursorConnected,
  };
}
