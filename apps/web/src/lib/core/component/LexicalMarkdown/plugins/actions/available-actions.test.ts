import { interfaceLanguageReady, setInterfaceLanguage } from '@app/lib/i18n';
import { DatabaseQueryNode } from '@macro-inc/lexical-core/nodes/DatabaseQueryNode';
import { DocumentCardNode } from '@macro-inc/lexical-core/nodes/DocumentCardNode';
import { describe, expect, it } from 'vitest';
import { availableActions, searchActions } from './available-actions';
import type { Action } from './types';

const icon = () => null;
const run = () => {};

const actions: Action[] = [
  {
    id: 'database-query',
    name: 'Query',
    keywords: ['query'],
    category: 'Media',
    icon,
    dependencies: [DatabaseQueryNode],
    action: run,
  },
  {
    id: 'database',
    name: 'Database',
    keywords: ['database'],
    category: 'Media',
    icon,
    dependencies: [DocumentCardNode],
    action: run,
  },
  {
    id: 'paragraph',
    name: 'Normal Text',
    keywords: ['paragraph'],
    category: 'Elements',
    icon,
    action: run,
  },
];

describe('slash menu actions', () => {
  it('finds the same command by its displayed German label or its English alias', async () => {
    const heading: Action = {
      id: 'heading1',
      name: 'Heading 1',
      labelKey: 'markdownControls.heading1',
      keywords: ['h1'],
      category: 'Formatting',
      icon,
      action: run,
    };
    setInterfaceLanguage('de');
    try {
      await interfaceLanguageReady(5000);
      for (const query of ['überschrift', 'h1']) {
        expect(searchActions(query, [...actions, heading])).toEqual([heading]);
      }
    } finally {
      setInterfaceLanguage('en');
    }
  });
  it('offers the database answer while databases are on', () => {
    expect(
      availableActions(actions, {
        databasesEnabled: true,
        promptBlocksEnabled: false,
        hasNodes: () => true,
      }).map((action) => action.id)
    ).toEqual(['database-query', 'database', 'paragraph']);
  });

  it('leaves the database answer out while databases are off', () => {
    expect(
      availableActions(actions, {
        databasesEnabled: false,
        promptBlocksEnabled: false,
        hasNodes: () => true,
      }).map((action) => action.id)
    ).toEqual(['paragraph']);
  });

  it('leaves out ignored actions and actions whose nodes the editor lacks', () => {
    expect(
      availableActions(actions, {
        databasesEnabled: true,
        promptBlocksEnabled: false,
        hasNodes: () => false,
      }).map((action) => action.id)
    ).toEqual(['paragraph']);
    expect(
      availableActions(actions, {
        databasesEnabled: true,
        promptBlocksEnabled: false,
        ignoreActionIds: ['paragraph'],
        hasNodes: () => true,
      }).map((action) => action.id)
    ).toEqual(['database-query', 'database']);
  });

  it('offers prompt blocks only in editors that allow them', () => {
    const withPrompt: Action[] = [
      ...actions,
      {
        id: 'prompt',
        name: 'Prompt',
        keywords: ['prompt'],
        category: 'Elements',
        icon,
        action: run,
      },
    ];
    const ids = (promptBlocksEnabled: boolean) =>
      availableActions(withPrompt, {
        databasesEnabled: false,
        promptBlocksEnabled,
        hasNodes: () => true,
      }).map((action) => action.id);
    expect(ids(true)).toEqual(['paragraph', 'prompt']);
    expect(ids(false)).toEqual(['paragraph']);
  });
});
