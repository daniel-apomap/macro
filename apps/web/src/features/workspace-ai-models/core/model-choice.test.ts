import { describe, expect, it } from 'vitest';
import {
  editableChoice,
  isChoiceChanged,
  savableChoice,
  setDefaultEffort,
  setDefaultModel,
  setModelAllowed,
  setRoutineEffort,
  UNSET_EFFORT,
} from './model-choice';

const catalog = ['mistral/large', 'mistral/flash', 'mistral/glm'];

describe('editableChoice', () => {
  it('checks nothing and preselects no default before an admin chooses', () => {
    const nothing = {
      allowed: [],
      default: null,
      defaultEfforts: {},
      routineEfforts: {},
    };

    expect(editableChoice(nothing, catalog)).toEqual(nothing);
  });

  it('orders stored models by the catalog and drops ids it no longer lists', () => {
    expect(
      editableChoice(
        {
          allowed: ['mistral/glm', 'mistral/retired', 'mistral/large'],
          default: 'mistral/glm',
          defaultEfforts: { 'mistral/glm': 'max', 'mistral/retired': 'low' },
          routineEfforts: { 'mistral/retired': 'high' },
        },
        catalog
      )
    ).toEqual({
      allowed: ['mistral/large', 'mistral/glm'],
      default: 'mistral/glm',
      defaultEfforts: { 'mistral/glm': 'max' },
      routineEfforts: {},
    });
  });

  it('gives a stored policy without a default its first allowed model', () => {
    expect(
      editableChoice(
        {
          allowed: ['mistral/flash', 'mistral/glm'],
          default: null,
          defaultEfforts: {},
          routineEfforts: {},
        },
        catalog
      )
    ).toEqual({
      allowed: ['mistral/flash', 'mistral/glm'],
      default: 'mistral/flash',
      defaultEfforts: {},
      routineEfforts: {},
    });
  });
});

describe('setModelAllowed', () => {
  it('moves the default to the first model still checked when it is unchecked', () => {
    const choice = {
      allowed: ['mistral/large', 'mistral/flash', 'mistral/glm'],
      default: 'mistral/large',
      defaultEfforts: {},
      routineEfforts: {},
    };

    expect(setModelAllowed(choice, catalog, 'mistral/large', false)).toEqual({
      allowed: ['mistral/flash', 'mistral/glm'],
      default: 'mistral/flash',
      defaultEfforts: {},
      routineEfforts: {},
    });
  });

  it('makes the first checked model the default and keeps it as more are checked', () => {
    const first = setModelAllowed(
      { allowed: [], default: null, defaultEfforts: {}, routineEfforts: {} },
      catalog,
      'mistral/glm',
      true
    );
    const second = setModelAllowed(first, catalog, 'mistral/large', true);

    expect(first).toEqual({
      allowed: ['mistral/glm'],
      default: 'mistral/glm',
      defaultEfforts: {},
      routineEfforts: {},
    });
    expect(savableChoice(second)).toEqual({
      allowed: ['mistral/large', 'mistral/glm'],
      default: 'mistral/glm',
      defaultEfforts: {},
      routineEfforts: {},
    });
  });

  it('leaves no default and nothing to save once the last model is unchecked', () => {
    const choice = setModelAllowed(
      {
        allowed: ['mistral/flash'],
        default: 'mistral/flash',
        defaultEfforts: {},
        routineEfforts: {},
      },
      catalog,
      'mistral/flash',
      false
    );

    expect(choice).toEqual({
      allowed: [],
      default: null,
      defaultEfforts: {},
      routineEfforts: {},
    });
    expect(savableChoice(choice)).toBeUndefined();
  });

  it('drops the efforts of a model that is unchecked', () => {
    const choice = {
      allowed: ['mistral/large', 'mistral/glm'],
      default: 'mistral/large',
      defaultEfforts: { 'mistral/large': 'low', 'mistral/glm': 'max' },
      routineEfforts: { 'mistral/glm': 'high' },
    };
    const unchecked = setModelAllowed(choice, catalog, 'mistral/glm', false);

    expect(savableChoice(unchecked)).toEqual({
      allowed: ['mistral/large'],
      default: 'mistral/large',
      defaultEfforts: { 'mistral/large': 'low' },
      routineEfforts: {},
    });
    // Checking it again does not bring its old efforts back.
    const rechecked = setModelAllowed(unchecked, catalog, 'mistral/glm', true);
    expect(rechecked.defaultEfforts).toEqual({ 'mistral/large': 'low' });
    expect(rechecked.routineEfforts).toEqual({});
  });
});

describe('setDefaultModel', () => {
  it('refuses a model that is not checked', () => {
    const choice = {
      allowed: ['mistral/large'],
      default: 'mistral/large',
      defaultEfforts: {},
      routineEfforts: {},
    };

    expect(setDefaultModel(choice, 'mistral/glm')).toEqual(choice);
    expect(
      setDefaultModel(
        {
          allowed: ['mistral/large', 'mistral/glm'],
          default: 'mistral/large',
          defaultEfforts: {},
          routineEfforts: {},
        },
        'mistral/glm'
      )
    ).toEqual({
      allowed: ['mistral/large', 'mistral/glm'],
      default: 'mistral/glm',
      defaultEfforts: {},
      routineEfforts: {},
    });
  });
});

describe('setDefaultEffort and setRoutineEffort', () => {
  it('set and clear the effort of a checked model only', () => {
    const choice = {
      allowed: ['mistral/large', 'mistral/glm'],
      default: 'mistral/large',
      defaultEfforts: { 'mistral/glm': 'max' },
      routineEfforts: {},
    };
    const low = setDefaultEffort(choice, 'mistral/large', 'low');

    expect(low.defaultEfforts).toEqual({
      'mistral/glm': 'max',
      'mistral/large': 'low',
    });
    expect(
      setDefaultEffort(low, 'mistral/glm', UNSET_EFFORT).defaultEfforts
    ).toEqual({ 'mistral/large': 'low' });
    expect(setDefaultEffort(choice, 'mistral/flash', 'high')).toEqual(choice);
  });

  it('keep routine efforts apart from default efforts', () => {
    const choice = {
      allowed: ['mistral/large'],
      default: 'mistral/large',
      defaultEfforts: { 'mistral/large': 'low' },
      routineEfforts: {},
    };
    const medium = setRoutineEffort(choice, 'mistral/large', 'medium');

    expect(medium).toEqual({
      ...choice,
      routineEfforts: { 'mistral/large': 'medium' },
    });
    expect(setRoutineEffort(medium, 'mistral/large', UNSET_EFFORT)).toEqual(
      choice
    );
    expect(setRoutineEffort(choice, 'mistral/glm', 'high')).toEqual(choice);
  });
});

describe('isChoiceChanged', () => {
  it('reports no change once an unchecked model is checked again', () => {
    const stored = {
      allowed: ['mistral/large', 'mistral/flash'],
      default: 'mistral/flash',
      defaultEfforts: {},
      routineEfforts: {},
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
      routineEfforts: {},
    };

    expect(
      isChoiceChanged(setDefaultModel(stored, 'mistral/large'), stored)
    ).toBe(true);
  });

  it('reports a new effort as a change until it is set back', () => {
    const stored = {
      allowed: ['mistral/large', 'mistral/flash'],
      default: 'mistral/flash',
      defaultEfforts: { 'mistral/flash': 'none' },
      routineEfforts: {},
    };
    const high = setDefaultEffort(stored, 'mistral/flash', 'high');
    const cleared = setDefaultEffort(stored, 'mistral/flash', UNSET_EFFORT);
    const routine = setRoutineEffort(stored, 'mistral/flash', 'max');

    expect(isChoiceChanged(high, stored)).toBe(true);
    expect(isChoiceChanged(cleared, stored)).toBe(true);
    expect(isChoiceChanged(routine, stored)).toBe(true);
    expect(
      isChoiceChanged(setDefaultEffort(high, 'mistral/flash', 'none'), stored)
    ).toBe(false);
    expect(
      isChoiceChanged(
        setRoutineEffort(routine, 'mistral/flash', UNSET_EFFORT),
        stored
      )
    ).toBe(false);
  });
});
