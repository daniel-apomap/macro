import type { Pool } from 'pg';
import type { MacroClient } from './macro.ts';
import type { Secrets } from './secrets.ts';
import type { DhlClient } from './shipping/dhl.ts';

/** What every part of the service works with. */
export type App = {
  pool: Pool;
  /** The workspace's address, which customers' links start with. */
  origin: string;
  /** The workspace's calendar date, YYYY-MM-DD. */
  today: () => string;
  secrets: Secrets;
  macro: MacroClient;
  dhl: DhlClient;
  /** For payment services. */
  fetch: typeof fetch;
};
