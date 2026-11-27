/**
 * Destinations and creatables the self-hosted build serves from its own
 * services. Every other entry point is hidden there: its screen would only
 * report that its hosted service could not be reached.
 */
const SELF_HOSTED_VIEWS: ReadonlySet<string> = new Set([
  'home',
  'documents',
  'calendar',
]);

const SELF_HOSTED_CREATABLES: ReadonlySet<string> = new Set(['md', 'project']);

const selfHosted = import.meta.env.MODE === 'selfhost';

/** Whether a rail, dock or Go To destination exists in this build. */
export function viewExistsInBuild(viewId: string): boolean {
  return !selfHosted || SELF_HOSTED_VIEWS.has(viewId);
}

/** Whether a create-menu entry exists in this build. */
export function creatableExistsInBuild(blockName: string): boolean {
  return !selfHosted || SELF_HOSTED_CREATABLES.has(blockName);
}
