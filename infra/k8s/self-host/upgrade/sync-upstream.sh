#!/usr/bin/env bash
# Merge the latest upstream main into a new sync branch of the fork.
#
#   bash infra/k8s/self-host/upgrade/sync-upstream.sh [FORK_BRANCH]
#
# FORK_BRANCH defaults to the current branch. The script never pushes,
# deploys, rebases or rewrites history. It stops on a dirty index, a missing
# common ancestor, or failed preview before creating a sync branch.
set -euo pipefail
\cd "$(git rev-parse --show-toplevel)"

upstream_url=https://github.com/macro-inc/macro.git
fork_branch=${1:-$(git branch --show-current)}
checks=infra/k8s/self-host/upgrade

if [ -z "$fork_branch" ]; then
  echo "Check out the fork branch first, or pass it as the first argument." >&2
  exit 2
fi
if ! git diff --cached --quiet || ! git diff --quiet; then
  echo "The checkout has uncommitted changes; commit or set them aside first." >&2
  exit 2
fi
release=$(git rev-parse --verify --end-of-options "$fork_branch^{commit}")

if ! git remote get-url upstream >/dev/null 2>&1; then
  git remote add upstream "$upstream_url"
fi
# Fetch-only: a private commit can never be pushed to the canonical project.
git remote set-url --push upstream DISABLED
git fetch --no-tags upstream refs/heads/main:refs/remotes/upstream/main
target=$(git rev-parse refs/remotes/upstream/main)

# Shallow clones (CI runners, agent worktrees) may lack the fork point.
# Deepen the selected target, not a moving branch name.
attempt=0
until base=$(git merge-base "$release" "$target" 2>/dev/null); do
  attempt=$((attempt + 1))
  if [ "$(git rev-parse --is-shallow-repository)" != true ] || [ "$attempt" -gt 10 ]; then
    echo "No common ancestor with upstream ${target:0:12}. See $checks/README.md." >&2
    exit 1
  fi
  git fetch --no-tags --deepen=200 upstream "$target"
  git fetch --no-tags --deepen=200 origin "$fork_branch" 2>/dev/null || true
done

if git merge-base --is-ancestor "$target" "$release"; then
  echo "$fork_branch already contains upstream ${target:0:12}."
  exit 0
fi

echo "Incoming upstream commits: $(git rev-list --count "$base..$target")"
# A clean Git merge can still introduce two files with the same SQLx version.
# Validate the preview tree before changing the checkout.
python3 "$checks/preflight.py" "$target" --release "$release"

sync_branch="sync/upstream-$(date -u +%Y-%m-%d)-${target:0:8}"
git switch -c "$sync_branch" "$release"
if ! git merge --no-ff --no-edit -m "chore(selfhost): merge upstream main into the fork" "$target"; then
  echo
  echo "Resolve the conflicts above on $sync_branch, commit, then run:"
  echo "  python3 $checks/preflight.py $target --release $release --candidate HEAD"
  exit 1
fi

python3 "$checks/preflight.py" "$target" --release "$release" --candidate HEAD
if ! git diff --quiet "$release" HEAD -- apps/web; then
  python3 infra/k8s/self-host/web/selfhost-flags.py --check
  python3 "$checks/check_translations.py" "$release" HEAD
fi

# CalDAV is a third calendar provider. Upstream SQL that lists only the two
# hosted providers silently skips CalDAV calendars; review each new hit and
# add 'caldav' (docs/design/selfhost-caldav-calendar.md, provider sweep).
provider_literals() {
  { git grep -h -i -E "in \('google', *'outlook'\)" "$1" -- '*.rs' || true; } \
    | sed 's/^[[:space:]]*//' | sort
}
new_literals=$(comm -13 <(provider_literals "$release") <(provider_literals HEAD))
if [ -n "$new_literals" ]; then
  echo "New upstream SQL limited to IN ('google','outlook'); include 'caldav' where it applies:" >&2
  printf '%s\n' "$new_literals" >&2
  echo "Resolve on $sync_branch before fast-forwarding $fork_branch." >&2
  exit 1
fi

cat <<EOF

Merged upstream ${target:0:12} into $sync_branch.
Next: type-check and test the changed areas, review the full incoming diff
for renamed contracts the fork depends on, then fast-forward $fork_branch:
  git switch $fork_branch && git merge --ff-only $sync_branch
EOF
