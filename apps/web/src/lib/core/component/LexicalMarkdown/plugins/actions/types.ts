import type { PluralKey, TranslationKey } from '@app/lib/i18n';
import type { KlassConstructor, LexicalEditor, LexicalNode } from 'lexical';
import type { Component } from 'solid-js';

export type ActionContext = {
  sourceDocumentId?: string;
  sourceBlockName?: string;
  disableMentionTracking?: boolean;
};

export type Action = {
  id: string;
  /** Stable English search alias; the menu displays labelKey when provided. */
  name: string;
  labelKey?: Exclude<TranslationKey, PluralKey>;
  keywords: string[];
  icon: Component<{ class?: string }>;
  category: string;
  action: (editor: LexicalEditor, context?: ActionContext) => void;
  shortcut?: string;
  dependencies?: Array<KlassConstructor<typeof LexicalNode>>;
};

// TODO (seamus): Actually organize the items based on category.
export enum ActionCategory {
  FORMAT = 'Formatting',
  ELEMENT = 'Elements',
  MEDIA = 'Media',
}
