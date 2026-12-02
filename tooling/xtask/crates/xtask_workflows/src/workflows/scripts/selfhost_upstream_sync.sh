set -euo pipefail

git config user.name 'github-actions[bot]'
git config user.email '41898282+github-actions[bot]@users.noreply.github.com'
bash infra/k8s/self-host/upgrade/sync-upstream.sh "$FORK_BRANCH"

branch=$(git branch --show-current)
case "$branch" in
  sync/upstream-*) printf 'branch=%s\n' "$branch" >> "$GITHUB_OUTPUT" ;;
  *) exit 0 ;; # The fork already contains the target.
esac
