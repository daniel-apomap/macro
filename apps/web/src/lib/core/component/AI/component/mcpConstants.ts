const SELF_HOSTED = import.meta.env.MODE === 'selfhost';

/**
 * Self-hosted installations serve MCP on their own origin and authenticate
 * each request with the user's API key (Settings → API Keys); they run no
 * OAuth broker, so browser-based clients that need OAuth are not offered.
 */
export const MACRO_MCP_URL = SELF_HOSTED
  ? `${globalThis.location?.origin ?? ''}/mcp`
  : 'https://mcp-server.macro.com/mcp';

/** The header a self-hosted MCP client sends its API key in. */
export const MACRO_MCP_API_KEY_HEADER = 'x-macro-user-api-key';
const API_KEY_PLACEHOLDER = 'YOUR_API_KEY';

export const MACRO_MCP_CONFIG = JSON.stringify(
  {
    mcpServers: {
      macro: {
        type: 'http',
        url: MACRO_MCP_URL,
        ...(SELF_HOSTED && {
          headers: { [MACRO_MCP_API_KEY_HEADER]: API_KEY_PLACEHOLDER },
        }),
      },
    },
  },
  null,
  2
);

export const CLI_COMMANDS = SELF_HOSTED
  ? ([
      {
        key: 'claude-cli',
        label: 'Claude Code',
        command: `claude mcp add --transport http macro ${MACRO_MCP_URL} --header "${MACRO_MCP_API_KEY_HEADER}: ${API_KEY_PLACEHOLDER}"`,
      },
    ] as const)
  : ([
      {
        key: 'claude-cli',
        label: 'Claude Code',
        command: `claude mcp add --transport http macro ${MACRO_MCP_URL}`,
      },
      {
        key: 'codex-cli',
        label: 'Codex CLI',
        command: `codex mcp add macro --url ${MACRO_MCP_URL}`,
      },
    ] as const);

export const WEB_CLIENTS = SELF_HOSTED
  ? ([] as const)
  : ([
      {
        key: 'claude-web',
        label: 'Claude.ai',
        hintKey: 'settingsCredentials.claudeMcpHint',
      },
      {
        key: 'chatgpt-web',
        label: 'ChatGPT',
        hintKey: 'settingsCredentials.chatgptMcpHint',
      },
    ] as const);
