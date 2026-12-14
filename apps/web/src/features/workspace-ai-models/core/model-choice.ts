/** Reasoning efforts by model id; a model left out has none set. */
type Efforts = Readonly<Record<string, string>>;

/**
 * The models employees may use, the one new chats start with, and the
 * reasoning effort turns on a model run at until their chat chooses one, as
 * workspace-auth stores them and Settings → AI models edits them:
 * `defaultEfforts` for the Macro agent, chats and members' own agents (unset:
 * the provider's default) and `routineEfforts` for routines (unset: the
 * default effort). A missing default means no admin has chosen yet or the
 * catalog dropped the saved default.
 */
export type ModelChoice = {
  allowed: readonly string[];
  default: string | null;
  defaultEfforts: Efforts;
  routineEfforts: Efforts;
};

/**
 * The select value for a model with no effort set: the provider's default
 * for a default effort, the default effort for a routine effort.
 */
export const UNSET_EFFORT = 'default';

/** The efforts of models in `allowed` only. */
function allowedEfforts(efforts: Efforts, allowed: readonly string[]) {
  return Object.fromEntries(
    Object.entries(efforts).filter(([id]) => allowed.includes(id))
  );
}

// Keeps the preferred default while it is still allowed; otherwise the first
// allowed model in catalog order takes over, and with none allowed there is
// no default. Efforts of models no longer allowed are dropped.
function withDefault(
  allowed: readonly string[],
  preferred: string | null,
  choice: Pick<ModelChoice, 'defaultEfforts' | 'routineEfforts'>
): ModelChoice {
  const defaultEfforts = allowedEfforts(choice.defaultEfforts, allowed);
  const routineEfforts = allowedEfforts(choice.routineEfforts, allowed);
  const defaultModel =
    preferred !== null && allowed.includes(preferred)
      ? preferred
      : (allowed[0] ?? null);
  return { allowed, default: defaultModel, defaultEfforts, routineEfforts };
}

/**
 * The page's starting point for a stored choice: its models in catalog
 * order, without ids the catalog no longer lists. Nothing stored checks
 * nothing.
 */
export function editableChoice(
  stored: ModelChoice,
  catalogIds: readonly string[]
): ModelChoice {
  const allowed = catalogIds.filter((id) => stored.allowed.includes(id));
  return withDefault(allowed, stored.default, stored);
}

/**
 * Checks or unchecks one catalog model. Unchecking the default moves it to
 * the first model still checked; checking a model when none was checked makes
 * it the default. An unchecked model loses its efforts.
 */
export function setModelAllowed(
  choice: ModelChoice,
  catalogIds: readonly string[],
  id: string,
  allowed: boolean
): ModelChoice {
  const next = catalogIds.filter((candidate) =>
    candidate === id ? allowed : choice.allowed.includes(candidate)
  );
  return withDefault(next, choice.default, choice);
}

/** Makes an allowed model the default; any other id changes nothing. */
export function setDefaultModel(choice: ModelChoice, id: string): ModelChoice {
  if (!choice.allowed.includes(id)) return choice;
  return { ...choice, default: id };
}

/** `efforts` with `id` set to `effort`, or unset by `UNSET_EFFORT`. */
function withEffort(efforts: Efforts, id: string, effort: string): Efforts {
  const { [id]: _previous, ...others } = efforts;
  return effort === UNSET_EFFORT ? others : { ...others, [id]: effort };
}

/**
 * Sets the effort the Macro agent, chats and own agents on an allowed model
 * start at, or with `UNSET_EFFORT` leaves it at its provider's default; any
 * other model changes nothing.
 */
export function setDefaultEffort(
  choice: ModelChoice,
  id: string,
  effort: string
): ModelChoice {
  if (!choice.allowed.includes(id)) return choice;
  return {
    ...choice,
    defaultEfforts: withEffort(choice.defaultEfforts, id, effort),
  };
}

/**
 * Sets the effort routines on an allowed model run at, or with
 * `UNSET_EFFORT` makes them follow its default effort; any other model
 * changes nothing.
 */
export function setRoutineEffort(
  choice: ModelChoice,
  id: string,
  effort: string
): ModelChoice {
  if (!choice.allowed.includes(id)) return choice;
  return {
    ...choice,
    routineEfforts: withEffort(choice.routineEfforts, id, effort),
  };
}

/** A complete choice, ready to store. */
export type SavableChoice = {
  allowed: string[];
  default: string;
  defaultEfforts: Record<string, string>;
  routineEfforts: Record<string, string>;
};

/**
 * The request that stores this choice, or nothing while no model is allowed:
 * the page never submits an empty list.
 */
export function savableChoice(choice: ModelChoice): SavableChoice | undefined {
  if (choice.default === null || choice.allowed.length === 0) return undefined;
  return {
    allowed: [...choice.allowed],
    default: choice.default,
    defaultEfforts: { ...choice.defaultEfforts },
    routineEfforts: { ...choice.routineEfforts },
  };
}

function isEffortsChanged(efforts: Efforts, stored: Efforts): boolean {
  const entries = Object.entries(efforts);
  if (entries.length !== Object.keys(stored).length) return true;
  return entries.some(([id, effort]) => stored[id] !== effort);
}

/** Whether saving `choice` would change what is stored. */
export function isChoiceChanged(
  choice: ModelChoice,
  stored: ModelChoice
): boolean {
  if (choice.default !== stored.default) return true;
  if (choice.allowed.length !== stored.allowed.length) return true;
  if (choice.allowed.some((id) => !stored.allowed.includes(id))) return true;
  return (
    isEffortsChanged(choice.defaultEfforts, stored.defaultEfforts) ||
    isEffortsChanged(choice.routineEfforts, stored.routineEfforts)
  );
}
