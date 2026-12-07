/**
 * Client for dismissed sidebar prompts on the document cognition service
 * (the onboarding crate's `/onboarding/prompts` routes).
 */
import { SERVER_HOSTS } from '@core/constant/servers';
import { fetchWithToken } from '@core/util/fetchWithToken';
import type { DismissedPrompts } from './generated/schemas/dismissedPrompts';

export type { DismissedPrompts };

const dcsHost: string = SERVER_HOSTS['cognition-service'];

/**
 * A path segment for a prompt id. Ids like `import:crm` keep their `:`,
 * which a path segment allows: the self-hosted gateway refuses percent
 * escapes outside the app, and the server decodes either form.
 */
const encodePromptId = (promptId: string) =>
  encodeURIComponent(promptId).replaceAll('%3A', ':');

export const promptDismissalsClient = {
  /** The prompts the user dismissed on any device. */
  async list() {
    return await fetchWithToken<DismissedPrompts>(
      `${dcsHost}/onboarding/prompts`,
      { method: 'GET' }
    );
  },

  /**
   * Dismiss one prompt everywhere (idempotent). It may be sent as the page
   * closes, so the request outlives the page.
   */
  async dismiss(promptId: string) {
    return await fetchWithToken(
      `${dcsHost}/onboarding/prompts/${encodePromptId(promptId)}/dismiss`,
      { method: 'POST', keepalive: true }
    );
  },
};
