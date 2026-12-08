import { describe, expect, it } from 'vitest';
import {
  editableChoice,
  isChoiceChanged,
  PROVIDER_EFFORT,
  savableChoice,
  setDefaultEffort,
  setDefaultModel,
  setModelAllowed,
} from './model-choice';

const catalog = ['mistral/large', 'mistral/flash', 'mistral/glm'];

describe('editableChoice', () => {
  it('checks nothing and preselects no default before an admin chooses', () => {
    expect(
      editableChoice(
        { allowed: [], default: null, defaultEfforts: {} },
        catalog
      )
    ).toEqual({
      allowed: [],
      default: null,
      defaultEfforts: {},
    });
  });

  it('orders stored models by the catalog and drops ids it no longer lists', () => {
    expect(
      editableChoice(
        {
          allowed: ['mistral/glm', 'mistral/retired', 'mistral/large'],
          default: 'mistral/glm',
          defaultEfforts: { 'mistral/glm': 'max', 'mistral/retired': 'low' },
        },
        catalog
      )
    ).toEqual({
      allowed: ['mistral/large', 'mistral/glm'],
      default: 'mistral/glm',
      defaultEfforts: { 'mistral/glm': 'max' },
    });
  });

  it('gives a stored policy without a default its first allowed model', () => {
    expect(
      editableChoice(
        {
          allowed: ['mistral/flash', 'mistral/glm'],
          default: null,
          defaultEfforts: {},
        },
        catalog
      )
    ).toEqual({
      allowed: ['mistral/flash', 'mistral/glm'],
      default: 'mistral/flash',
      defaultEfforts: {},
    });
  });
});

describe('setModelAllowed', () => {
  it('moves the default to the first model still checked when it is unchecked', () => {
    const choice = {
      allowed: ['mistral/large', 'mistral/flash', 'mistral/glm'],
      default: 'mistral/large',
      defaultEfforts: {},
    };

    expect(setModelAllowed(choice, catalog, 'mistral/large', false)).toEqual({
      allowed: ['mistral/flash', 'mistral/glm'],
      default: 'mistral/flash',
      defaultEfforts: {},
    });
  });

  it('makes the first checked model the default and keeps it as more are checked', () => {
    const first = setModelAllowed(
      { allowed: [], default: null, defaultEfforts: {} },
      catalog,
      'mistral/glm',
      true
    );
    const second = setModelAllowed(first, catalog, 'mistral/large', true);

    expect(first).toEqual({
      allowed: ['mistral/glm'],
      default: 'mistral/glm',
      defaultEfforts: {},
    });
    expect(savableChoice(second)).toEqual({
      allowed: ['mistral/large', 'mistral/glm'],
      default: 'mistral/glm',
      defaultEfforts: {},
    });
  });

  it('leaves no default and nothing to save once the last model is unchecked', () => {
    const choice = setModelAllowed(
      {
        allowed: ['mistral/flash'],
        default: 'mistral/flash',
        defaultEfforts: {},
      },
      catalog,
      'mistral/flash',
      false
    );

    expect(choice).toEqual({ allowed: [], default: null, defaultEfforts: {} });
    expect(savableChoice(choice)).toBeUndefined();
  });

  it('drops the default effort of a model that is unchecked', () => {
    const choice = {
      allowed: ['mistral/large', 'mistral/glm'],
      default: 'mistral/large',
      defaultEfforts: { 'mistral/large': 'low', 'mistral/glm': 'max' },
    };
    const unchecked = setModelAllowed(choice, catalog, 'mistral/glm', false);

    expect(savableChoice(unchecked)).toEqual({
      allowed: ['mistral/large'],
      default: 'mistral/large',
      defaultEfforts: { 'mistral/large': 'low' },
    });
    // Checking it again does not bring its old effort back.
    expect(
      setModelAllowed(unchecked, catalog, 'mistral/glm', true).defaultEfforts
    ).toEqual({ 'mistral/large': 'low' });
  });
});

describe('setDefaultModel', () => {
  it('refuses a model that is not checked', () => {
    const choice = {
      allowed: ['mistral/large'],
      default: 'mistral/large',
      defaultEfforts: {},
    };

    expect(setDefaultModel(choice, 'mistral/glm')).toEqual(choice);
    expect(
      setDefaultModel(
        {
          allowed: ['mistral/large', 'mistral/glm'],
          default: 'mistral/large',
          defaultEfforts: {},
        },
        'mistral/glm'
      )
    ).toEqual({
      allowed: ['mistral/large', 'mistral/glm'],
      default: 'mistral/glm',
      defaultEfforts: {},
    });
  });
});

describe('setDefaultEffort', () => {
  it('sets and clears the effort of a checked model only', () => {
    const choice = {
      allowed: ['mistral/large', 'mistral/glm'],
      default: 'mistral/large',
      defaultEfforts: { 'mistral/glm': 'max' },
    };
    const low = setDefaultEffort(choice, 'mistral/large', 'low');

    expect(low.defaultEfforts).toEqual({
      'mistral/glm': 'max',
      'mistral/large': 'low',
    });
    expect(
      setDefaultEffort(low, 'mistral/glm', PROVIDER_EFFORT).defaultEfforts
    ).toEqual({ 'mistral/large': 'low' });
    expect(setDefaultEffort(choice, 'mistral/flash', 'high')).toEqual(choice);
  });
});

describe('isChoiceChanged', () => {
  it('reports no change once an unchecked model is checked again', () => {
    const stored = {
      allowed: ['mistral/large', 'mistral/flash'],
      default: 'mistral/flash',
      defaultEfforts: {},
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
      defaultEfforts: {},
    };

    expect(
      isChoiceChanged(setDefaultModel(stored, 'mistral/large'), stored)
    ).toBe(true);
  });

  it('reports a new default effort as a change until it is set back', () => {
    const stored = {
      allowed: ['mistral/large', 'mistral/flash'],
      default: 'mistral/flash',
      defaultEfforts: { 'mistral/flash': 'none' },
    };
    const high = setDefaultEffort(stored, 'mistral/flash', 'high');
    const cleared = setDefaultEffort(stored, 'mistral/flash', PROVIDER_EFFORT);

    expect(isChoiceChanged(high, stored)).toBe(true);
    expect(isChoiceChanged(cleared, stored)).toBe(true);
    expect(
      isChoiceChanged(setDefaultEffort(high, 'mistral/flash', 'none'), stored)
    ).toBe(false);
  });
});
