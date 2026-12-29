import type { Catalog } from '../core/pricing';

/** What the catalogue page gives each entry's dialog. */
export type EditorProps<T> = {
  /** The catalogue as saved now; it changes when someone else saves. */
  catalog: Catalog;
  /** The entry being edited, or undefined for a new one. */
  entry: T | undefined;
  saving: boolean;
  onSave: (next: Catalog, message: string) => void;
  onClose: () => void;
};

/**
 * A copy to edit or save. Entries are JSON data behind reactive proxies.
 * `structuredClone` refuses a proxy, and unwrapping it first would read the
 * values untracked, so what depends on the copy would miss later edits.
 */
export const copyOf = <T>(entry: T): T => JSON.parse(JSON.stringify(entry));
