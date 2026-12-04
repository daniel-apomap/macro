import { t } from '@app/lib/i18n';
import { fuzzyFilter } from '@core/util/fuzzy';
import type { Action } from './types';

/** Search what the menu displays without losing typed English slash aliases. */
export function searchActions(query: string, actions: Action[]): Action[] {
  return fuzzyFilter(query, actions, (item) => {
    const aliases = [item.name, ...item.keywords];
    if (item.labelKey) {
      const label = t(item.labelKey);
      if (label !== item.name) aliases.push(label);
    }
    return aliases.join(' ');
  });
}

/** The slash-menu entries this editor offers, in their listed order. */
export function availableActions(
  actions: readonly Action[],
  options: {
    databasesEnabled: boolean;
    promptBlocksEnabled: boolean;
    ignoreActionIds?: readonly string[];
    hasNodes: (dependencies: NonNullable<Action['dependencies']>) => boolean;
  }
): Action[] {
  return actions.filter((action) => {
    if (
      (action.id === 'database-query' || action.id === 'database') &&
      !options.databasesEnabled
    )
      return false;
    if (action.id === 'prompt' && !options.promptBlocksEnabled) return false;
    if (options.ignoreActionIds?.includes(action.id)) return false;
    const { dependencies } = action;
    if (dependencies === undefined || dependencies.length === 0) return true;
    return options.hasNodes(dependencies);
  });
}
