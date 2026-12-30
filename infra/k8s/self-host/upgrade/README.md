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

To see what will actually ship, run again with the pinned baseline and
`--candidate HEAD` after integration. **Incoming paths** compares upstream
to the common base. **Release to candidate** compares the installation's
source revision to the final tree, including fork changes and deletions.
It lists changed service and library directories and flags common grant,
deployment, route, configuration and build files for review. These are
path hints, not an image dependency graph. A shared library change can
require rebuilding services whose own directories did not change.

## 2. Integrate on a candidate branch

`bash infra/k8s/self-host/upgrade/sync-upstream.sh [FORK_BRANCH]` pins both
commits, deepens a shallow clone until the fork point is found, and merges
upstream into a new `sync/upstream-<date>-<sha>` branch, running the preflight
before and after. A failed preview, including a migration collision or Git
conflict, stops before the script creates a branch or changes the checkout.
For a Git conflict use the manual procedure below with the two printed
commits. A migration collision needs review even if Git can merge the files.
The script never pushes or deploys.
Use this manually in the pilot. Actions stay disabled. Fetch only the
release branch and upstream `main`; neither deleting branches nor removing
upstream workflows is necessary. A merge touching the web app checks flag
declarations and compares the German catalog with the release using Bun.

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

## 3. Check the pilot

Use the same command after automatic or manual conflict resolution, from a
clean checkout of the reviewed integration commit. Requires Python 3.11,
PyYAML, Bun and the database tools below. Only run it on trusted code: the
translation checker runs the two revisions' catalog scripts.

```sh
python3 infra/k8s/self-host/upgrade/pilot.py --release "$RELEASE" --upstream "$TARGET"
```

This also checks both directions of the mail network policies, applies the
actual candidate grants to non-owner login roles in disposable PostgreSQL
and fires the deferred task catalog trigger for each. The baseline regression
pair is `f854aa2396f` (missing mail paths and task grants) and `4fac2fdd939`
(both present). Run `check_network.py --candidate SHA` and `rehearse.py`
with `--task-writers` to isolate them. `--mail-search` runs the candidate's
mail query with a separate login limited to the search grants. The newer draft writer needs the
additional `agents/mail` policies, checked with `--drafts`. Use `--offboard`
for the operator job's mail and meeting paths and `--enrichment` for the
worker connection to the isolated preview service.

For direct media, an active transcriber or recorder needs the same public
relay address as LiveKit. The render check rejects a missing relay policy,
an unpatched address or wrong transport even when recording is disabled.

Pass `--render /path/to/render.yaml` for the effective Kustomize output
and `--bundle` to run `just bundle selfhost` with the pilot switches after
the dependencies and WASM are built. The policy checker requires explicit
same-namespace app selectors and TCP ports. The pilot render also checks
pod labels, nonzero replicas and the operator's database policy selector.
The CRM editor build flag needs the `workers` profile and both policy route
files. A worker preview URL requires the preview deployment and both network paths.
It does not simulate the CNI,
DNS, Cilium policies, service endpoint readiness or the live database ACLs.

## 4. Find missing database access

```sh
git worktree add --detach /tmp/release "$RELEASE"
PGHOST=127.0.0.1 PGUSER=postgres python3 infra/k8s/self-host/upgrade/check_grants.py /tmp/release
```

Needs a disposable PostgreSQL 18 on loopback with a superuser, and `sqlx`. It
replays both releases' migrations and grant files, runs `EXPLAIN` on every
query each service can make as that service's login, and lists what is refused
now but was not before, by source file. Add each table a running path uses to
the grant file named in the script. Some lines stay: a service links libraries
it never calls, and nothing here writes the hosted connector tables. Also read
the trigger functions it lists, which run as the login that writes the table,
and grant `USAGE` on a sequence that code calls `nextval` on.

## 5. Rehearse the migrations separately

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
