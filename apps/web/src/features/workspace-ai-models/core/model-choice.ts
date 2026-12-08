/**
 * The models employees may use, the one new chats start with, and the
 * reasoning effort chats on a model run at until they choose one (model id
 * to effort; a model left out runs at its provider's default), as
 * workspace-auth stores them and Settings → AI models edits them. Nothing
 * allowed and no default means no admin has chosen yet.
 */
export type ModelChoice = {
  allowed: readonly string[];
  default: string | null;
  defaultEfforts: Readonly<Record<string, string>>;
};

/** The default effort that leaves a model at its provider's default. */
export const PROVIDER_EFFORT = 'default';

// Keeps the preferred default while it is still allowed; otherwise the first
// allowed model in catalog order takes over, and with none allowed there is
// no default. Default efforts of models no longer allowed are dropped.
function withDefault(
  allowed: readonly string[],
  preferred: string | null,
  efforts: Readonly<Record<string, string>>
): ModelChoice {
  const defaultEfforts = Object.fromEntries(
    Object.entries(efforts).filter(([id]) => allowed.includes(id))
  );
  if (preferred !== null && allowed.includes(preferred))
    return { allowed, default: preferred, defaultEfforts };
  return { allowed, default: allowed[0] ?? null, defaultEfforts };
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
  return withDefault(allowed, stored.default, stored.defaultEfforts);
}

/**
 * Checks or unchecks one catalog model. Unchecking the default moves it to
 * the first model still checked; checking a model when none was checked makes
 * it the default. An unchecked model loses its default effort.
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
  return withDefault(next, choice.default, choice.defaultEfforts);
}

/** Makes an allowed model the default; any other id changes nothing. */
export function setDefaultModel(choice: ModelChoice, id: string): ModelChoice {
  if (!choice.allowed.includes(id)) return choice;
  return { ...choice, default: id };
}

/**
 * Sets the effort chats on an allowed model start at, or with
 * `PROVIDER_EFFORT` leaves it at its provider's default; any other model
 * changes nothing.
 */
export function setDefaultEffort(
  choice: ModelChoice,
  id: string,
  effort: string
): ModelChoice {
  if (!choice.allowed.includes(id)) return choice;

  const { [id]: _previous, ...others } = choice.defaultEfforts;
  const defaultEfforts =
    effort === PROVIDER_EFFORT ? others : { ...others, [id]: effort };
  return { ...choice, defaultEfforts };
}

/** A complete choice, ready to store. */
export type SavableChoice = {
  allowed: string[];
  default: string;
  defaultEfforts: Record<string, string>;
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
  };
}

/** Whether saving `choice` would change what is stored. */
export function isChoiceChanged(
  choice: ModelChoice,
  stored: ModelChoice
): boolean {
  if (choice.default !== stored.default) return true;
  if (choice.allowed.length !== stored.allowed.length) return true;
  if (choice.allowed.some((id) => !stored.allowed.includes(id))) return true;

  const efforts = Object.entries(choice.defaultEfforts);
  if (efforts.length !== Object.keys(stored.defaultEfforts).length) return true;
  return efforts.some(([id, effort]) => stored.defaultEfforts[id] !== effort);
}
