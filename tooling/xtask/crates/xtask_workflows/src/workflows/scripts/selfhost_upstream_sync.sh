set -euo pipefail

open=$(gh pr list --base "$FORK_BRANCH" --state open --json headRefName \
  --jq '[.[] | select(.headRefName | startswith("sync/upstream-"))] | length')
if [ "$open" != 0 ]; then
  echo 'An upstream sync is already in review.'
  exit 0
fi

git config user.name 'github-actions[bot]'
git config user.email '41898282+github-actions[bot]@users.noreply.github.com'
bash infra/k8s/self-host/upgrade/sync-upstream.sh "$FORK_BRANCH"

branch=$(git branch --show-current)
case "$branch" in
  sync/upstream-*) ;;
  *) exit 0 ;; # The fork already contains the target.
esac

gh auth setup-git
git push origin "HEAD:refs/heads/$branch"
gh pr create --base "$FORK_BRANCH" --head "$branch" \
  --title 'chore(selfhost): merge upstream main into the fork' \
  --body 'Includes the current upstream main. Review the workflow preflight output before promoting this branch.'
