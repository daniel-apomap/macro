import { describe, expect, it } from 'vitest';
import {
  editableChoice,
  isChoiceChanged,
  savableChoice,
  setDefaultModel,
  setModelAllowed,
} from './model-choice';

const catalog = ['mistral/large', 'mistral/flash', 'mistral/glm'];

describe('editableChoice', () => {
  it('checks nothing and preselects no default before an admin chooses', () => {
    expect(editableChoice({ allowed: [], default: null }, catalog)).toEqual({
      allowed: [],
      default: null,
    });
  });

  it('orders stored models by the catalog and drops ids it no longer lists', () => {
    expect(
      editableChoice(
        {
          allowed: ['mistral/glm', 'mistral/retired', 'mistral/large'],
          default: 'mistral/glm',
        },
        catalog
      )
    ).toEqual({
      allowed: ['mistral/large', 'mistral/glm'],
      default: 'mistral/glm',
    });
  });

  it('gives a stored policy without a default its first allowed model', () => {
    expect(
      editableChoice(
        { allowed: ['mistral/flash', 'mistral/glm'], default: null },
        catalog
      )
    ).toEqual({
      allowed: ['mistral/flash', 'mistral/glm'],
      default: 'mistral/flash',
    });
  });
});

describe('setModelAllowed', () => {
  it('moves the default to the first model still checked when it is unchecked', () => {
    const choice = {
      allowed: ['mistral/large', 'mistral/flash', 'mistral/glm'],
      default: 'mistral/large',
    };

    expect(setModelAllowed(choice, catalog, 'mistral/large', false)).toEqual({
      allowed: ['mistral/flash', 'mistral/glm'],
      default: 'mistral/flash',
    });
  });

  it('makes the first checked model the default and keeps it as more are checked', () => {
    const first = setModelAllowed(
      { allowed: [], default: null },
      catalog,
      'mistral/glm',
      true
    );
    const second = setModelAllowed(first, catalog, 'mistral/large', true);

    expect(first).toEqual({ allowed: ['mistral/glm'], default: 'mistral/glm' });
    expect(savableChoice(second)).toEqual({
      allowed: ['mistral/large', 'mistral/glm'],
      default: 'mistral/glm',
    });
  });

  it('leaves no default and nothing to save once the last model is unchecked', () => {
    const choice = setModelAllowed(
      { allowed: ['mistral/flash'], default: 'mistral/flash' },
      catalog,
      'mistral/flash',
      false
    );

    expect(choice).toEqual({ allowed: [], default: null });
    expect(savableChoice(choice)).toBeUndefined();
  });
});

describe('setDefaultModel', () => {
  it('refuses a model that is not checked', () => {
    const choice = { allowed: ['mistral/large'], default: 'mistral/large' };

    expect(setDefaultModel(choice, 'mistral/glm')).toEqual(choice);
    expect(
      setDefaultModel(
        { allowed: ['mistral/large', 'mistral/glm'], default: 'mistral/large' },
        'mistral/glm'
      )
    ).toEqual({
      allowed: ['mistral/large', 'mistral/glm'],
      default: 'mistral/glm',
    });
  });
});

describe('isChoiceChanged', () => {
  it('reports no change once an unchecked model is checked again', () => {
    const stored = {
      allowed: ['mistral/large', 'mistral/flash'],
      default: 'mistral/flash',
    };
    const unchecked = setModelAllowed(stored, catalog, 'mistral/large', false);
    const restored = setModelAllowed(unchecked, catalog, 'mistral/large', true);

    expect(isChoiceChanged(unchecked, stored)).toBe(true);
    expect(isChoiceChanged(restored, stored)).toBe(false);
  });

  it('reports a new default as a change', () => {
    const stored = {
      allowed: ['mistral/large', 'mistral/flash'],
      default: 'mistral/flash',
    };

    expect(
      isChoiceChanged(setDefaultModel(stored, 'mistral/large'), stored)
    ).toBe(true);
  });
});
