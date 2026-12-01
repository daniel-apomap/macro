/**
 * The models employees may use and the one new chats start with, as
 * workspace-auth stores them and Settings → AI models edits them. Nothing
 * allowed and no default means no admin has chosen yet.
 */
export type ModelChoice = {
  allowed: readonly string[];
  default: string | null;
};

// Keeps the preferred default while it is still allowed; otherwise the first
// allowed model in catalog order takes over, and with none allowed there is
// no default.
function withDefault(
  allowed: readonly string[],
  preferred: string | null
): ModelChoice {
  if (preferred !== null && allowed.includes(preferred))
    return { allowed, default: preferred };
  return { allowed, default: allowed[0] ?? null };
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
  return withDefault(allowed, stored.default);
}

/**
 * Checks or unchecks one catalog model. Unchecking the default moves it to
 * the first model still checked; checking a model when none was checked makes
 * it the default.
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
  return withDefault(next, choice.default);
}

/** Makes an allowed model the default; any other id changes nothing. */
export function setDefaultModel(choice: ModelChoice, id: string): ModelChoice {
  if (!choice.allowed.includes(id)) return choice;
  return { ...choice, default: id };
}

/**
 * The request that stores this choice, or nothing while no model is allowed:
 * the page never submits an empty list.
 */
export function savableChoice(
  choice: ModelChoice
): { allowed: string[]; default: string } | undefined {
  if (choice.default === null || choice.allowed.length === 0) return undefined;
  return { allowed: [...choice.allowed], default: choice.default };
}

/** Whether saving `choice` would change what is stored. */
export function isChoiceChanged(
  choice: ModelChoice,
  stored: ModelChoice
): boolean {
  if (choice.default !== stored.default) return true;
  if (choice.allowed.length !== stored.allowed.length) return true;
  return choice.allowed.some((id) => !stored.allowed.includes(id));
}
