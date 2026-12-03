# Merging upstream into the fork

Keep one Git history with `macro-inc/macro`. Never copy upstream files into
the fork by hand. A source update does not by itself require a data
migration. Qualifying and deploying the result follows the
[release guide](../../../../docs/guides/self-hosted-release.md).

## 1. Preview incoming changes

Add the canonical project as a fetch-only remote once per clone:

```sh
git remote add upstream https://github.com/macro-inc/macro.git
git remote set-url --push upstream DISABLED
```

`RELEASE` is the deployed fork commit, not a branch name:

```sh
git fetch --no-tags upstream refs/heads/main:refs/remotes/upstream/main
TARGET=$(git rev-parse upstream/main)
git log --oneline "$RELEASE..$TARGET"
python3 infra/k8s/self-host/upgrade/preflight.py "$TARGET" --release "$RELEASE"
```

The preflight (Git 2.38+, Python 3) runs `git merge-tree` without touching
your branch. It reports paths both sides touched, incoming migrations and some
integration dependencies. Also read the full incoming diff: a renamed upstream
contract can break a fork file Git did not conflict on. If a clone lacks the
fork point, fetch the missing history; never use `--allow-unrelated-histories`.

## 2. Integrate on a candidate branch

`bash infra/k8s/self-host/upgrade/sync-upstream.sh [FORK_BRANCH]` pins both
commits, deepens a shallow clone until the fork point is found, and merges
upstream into a new `sync/upstream-<date>-<sha>` branch, running the preflight
before and after. It stops on conflicts and never pushes or deploys.
`.github/workflows/selfhost-upstream-sync.yml` runs it on weekday mornings and
opens a pull request for a clean merge; it is active only when
`fully-self-hosted-macro` is the fork's default branch and Actions are enabled.

To merge by hand, merge the **pinned** target into a branch at the fork tip
(never rebase the deployment branch) and rerun the preflight with
`--candidate HEAD`. Regenerate generated artifacts with the candidate's tools
rather than picking a side of a lockfile conflict. Review contracts, access
checks, SQL grants, auth semantics, Loro versions, image pins and new egress.

New SQLx migrations get unique time-based versions; released files stay
byte-identical. SQLx keys its ledger by version, so two files with the same
version merge cleanly in Git but break the ledger; the preflight blocks
duplicates and modified or deleted history. If a shipped fork migration
collides with upstream, stop and plan a reviewed reconciliation; never
renumber released history or edit `_sqlx_migrations`.

## 3. Rehearse the migrations

```sh
CHECKS=infra/k8s/self-host/upgrade
python3 -m unittest discover -s "$CHECKS"
python3 "$CHECKS/rehearse.py" "$RELEASE" HEAD \
  --seed "$CHECKS/seed.sql" --probe "$CHECKS/probe.sql"
```

The rehearsal creates its own throwaway PostgreSQL 18 cluster on a Unix
socket (needs `initdb`, `pg_ctl`, `psql`, `pg_dump`, pgvector,
`pg_stat_statements` and `sqlx`; run as non-root). It installs the old schema,
seeds representative rows, applies the candidate migrations twice, checks the
probed values and compares the result with a clean install. Add probes for new
storage. It does not test lock duration, the auth database, object bytes or
application behavior.

## Public runtime grants

The DSS route-all and agent harness logins used to get DML on future
`public` tables and sequences. Their repeatable grant files remove those
default ACLs and runtime access to the migration ledger; apply them as the
object-creating migration role **before** each upgrade (`psql -f` from a copy
that keeps the file layout, so `\ir` resolves). After migrations, grant new
objects by name to the service that uses them. Revoking a default does not
revoke privileges on existing objects.

For a **new** route-all or harness login on an already migrated database,
run the one-time compatibility bootstrap first:

```sh
psql -X "$OWNER_URL" -v service_role="$SERVICE_ROLE" -v owner_role="$MIGRATION_OWNER" \
  -f infra/k8s/self-host/upgrade/bootstrap-public-compatibility.sql
```

It grants the upstream-equivalent profile on current application relations
and refuses to run on a login that already has public object ACLs. Then apply
the installed components' grant files, which cover only private schemas,
functions and the room service login. Do not use it during upgrades.

## Optional Soup listing projection

Upstream's `20261118162031_source_items_enable.sql` installs write triggers
even with `SOUP_SOURCE_ITEMS_ENABLED` off. The `entity_access` trigger creates
temporary tables, so writes from a login without `TEMPORARY` (such as agent
session creation) fail. If no DSS reader enables the flag, run after SQLx, in
a quiet window, as the MacroDB owner:

```sh
psql -X "$OWNER_URL" -f infra/k8s/self-host/upgrade/disable-source-items.sql
```

It takes brief `SHARE ROW EXCLUSIVE` locks and changes no rows or grants;
`source_items_exact()` returns false afterwards. To opt in later, follow the
[upstream runbook](../../../../docs/runbooks/source-items.md).
