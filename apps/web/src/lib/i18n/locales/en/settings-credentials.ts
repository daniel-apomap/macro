export default {
  keysDescription:
    'Authenticate as yourself from scripts and integrations. Send the key in the {{header}} header. The secret is shown only once when you create a key.',
  keyLimit: {
    one: 'You can have at most {{count}} API key',
    other: 'You can have at most {{count}} API keys',
  },
  createKey: 'Create key',
  yourKeys: 'Your keys',
  yourKeysDescription: {
    one: 'Up to {{count}} key. Anyone with a key can act as you, so treat it like a password.',
    other:
      'Up to {{count}} keys. Anyone with a key can act as you, so treat them like passwords.',
  },
  keysUnavailable: 'Couldn’t load API keys.',
  firstKey: 'Create your first API key',
  firstKeyDescription:
    'Use a key to call Macro on your behalf. The full secret is shown only at creation.',
  createKeyFailed: 'Failed to create API key',
  deleteApiKey: 'Delete API key',
  deleteKey: 'Delete key',
  keyDeleted: 'API key deleted',
  deleteKeyFailed: 'Failed to delete API key',
  deleteDescription:
    'Delete {{name}}? This cannot be undone. Anything using this key will stop working.',
  keyCreatedAt: 'Created {{date}}',
  keyNeverExpires: 'Never expires',
  keyExpired: 'Expired',
  keyExpiredAt: 'Expired {{date}}',
  keyExpiresAt: 'Expires {{date}}',
  deleteNamed: 'Delete {{name}}',
  keyCreated: 'API key created',
  newKey: 'New API key',
  name: 'Name',
  nameExample: 'e.g. CI, local scripts',
  nameDescription: 'A label so you can tell keys apart later.',
  creatingKey: 'Creating…',
  apiKey: 'API key',
  shownOnce: 'Shown only once',
  keepKeySecure:
    'Store this key somewhere secure before closing. Send it as {{header}}.',
  mcpServer: 'Macro MCP server',
  mcpDescription: 'Connect other agents and tools to your Macro workspace.',
  connectClient: 'Connect a client',
  copy: 'Copy',
  copied: 'Copied',
  claudeMcpHint: 'Settings → Connectors → Add custom connector',
  chatgptMcpHint:
    'Settings → Apps → Advanced settings → enable Developer mode, then Create App',
};
