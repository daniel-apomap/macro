# Updating the private workspace fork

Keep one Git history with `macro-inc/macro`. Keep private services and deployment
configuration separate, but use the upstream entity records, authorization
services and file formats. Do not copy new upstream files into the fork by hand.
A source update does **not** automatically require a data migration.

## 1. Check for incoming changes

Set `origin` to your fork. Add the canonical project as a separate remote once
per clone. A fetch-only upstream avoids publishing private commits to it:

```sh
git remote add upstream https://github.com/macro-inc/macro.git
git remote set-url --push upstream DISABLED
git remote -v
```

Run the following periodically on your **build host**, not in the disconnected
cluster. `RELEASE` must be the deployed fork commit, not a moving branch name.
If development has advanced beyond it, run the merge preview against the fork
tip as well. Mirror upstream Git objects internally for disconnected builds.

```sh
git fetch --no-tags upstream refs/heads/main:refs/remotes/upstream/main
TARGET=$(git rev-parse upstream/main)
git log --oneline "$RELEASE..$TARGET"
python3 infra/k8s/self-host/upgrade/preflight.py "$TARGET" --release "$RELEASE"
```

The check needs Git 2.38+ and Python 3. It runs `git merge-tree` without changing
your branch, index or files. It reports paths both sides touched, incoming
migrations and some integration dependencies. Also review the full incoming
diff; a renamed upstream contract can break a fork file Git didn't conflict on.
Nothing schedules a merge, pushes code or deploys images.

If a runner restored only the tip commit, the files can be intact while Git
cannot prove where the fork diverged. Fetch the missing history from the fork
or use its original full clone. If the unpublished ancestors exist only on a
developer machine, transfer a Git bundle via company storage first. Do not
use `--allow-unrelated-histories` or invent a common ancestor.

If the old unpublished history cannot be recovered, the complete tracked
source can still be published **as a new branch with new commit IDs**. Keep the
original branch unchanged. Verify the fork base independently against your
release records. On a new branch at that published commit, apply the complete
tracked difference (including binary files and deletions), commit normally and
compare `git rev-parse OLD^{tree}` with `git rev-parse NEW^{tree}`. They must match
before integrating upstream. This is a source recovery, not restoration of the old
history. Use the preflight and populated-database rehearsal on the new lineage.

Before publication, verify the fork URL and visibility with `git remote -v`
and your Git host. `git push --dry-run origin HEAD:refs/heads/FEATURE_BRANCH`
does not modify remote refs. A Git HTTP 403 is a write authorization failure,
even if the API reports that the account has push access. Configure an approved
repository-scoped write credential in the runner, not in the checkout or chat.
Pushing a feature branch does not require a force-push or updating either `main`.

To deliver a reviewed feature branch from a runner without Git write access,
make a bundle on the runner. It includes committed changes only:

```sh
branch=$(git branch --show-current)
base=$(git rev-parse origin/main)
git merge-base --is-ancestor "$base" HEAD
git bundle create workspace-update.bundle "refs/heads/$branch" "^$base"
git bundle verify workspace-update.bundle
git rev-parse HEAD HEAD^{tree}        # record both with the artifact
```

Transfer the bundle through company storage. In a full clone of the same
fork containing `base`, run `git bundle verify /path/to/workspace-update.bundle`
and `git fetch /path/to/workspace-update.bundle refs/heads/FEATURE_BRANCH`.
Check `git rev-parse FETCH_HEAD FETCH_HEAD^{tree}` against the recorded pair.
After approval, `git push origin FETCH_HEAD:refs/heads/FEATURE_BRANCH`
publishes the feature branch. Replace `FEATURE_BRANCH` with the exact branch
from `git bundle list-heads`. Do not add the bundle to the repository.

## 2. Integrate on a candidate branch

`bash infra/k8s/self-host/upgrade/sync-upstream.sh [FORK_BRANCH]` runs these
steps: it adds the fetch-only `upstream` remote, pins both commits, deepens a
shallow clone until the fork point is found, and merges the selected upstream
commit into a new `sync/upstream-<date>-<sha>` branch. The preflight uses
those same commits before and after the merge even if a branch moves while
fetching history. It stops on conflicts and never pushes or deploys. Then
type-check, test, and fast-forward the fork branch.

`.github/workflows/selfhost-upstream-sync.yml` runs the script on weekday
mornings and opens a pull request for a clean merge; a conflict fails the
run for a person to resolve. It is inactive until the fork's default branch is
`fully-self-hosted-macro` (GitHub schedules only from the default branch) and
Actions are enabled for the fork. Enabling Actions also enables upstream's
workflows, so review or disable those first.

Start a review branch at the maintained fork tip. Merge the **pinned** target;
do not rebase a shared deployment branch. Preserve upstream behavior outside
the private profile. Review request/response contracts, access checks, SQL
grants, auth/session semantics, Loro versions, image pins and new egress.
Regenerate generated artifacts with the candidate's tools, not by choosing a
side of a lockfile conflict. Commit the resolution and verify both histories:

```sh
git switch -c upgrade/private-workspace "$FORK_TIP"
git merge --no-ff "$TARGET"
python3 infra/k8s/self-host/upgrade/preflight.py "$TARGET" \
  --release "$RELEASE" --candidate HEAD
```

Use unique time-based IDs for **new** SQLx migrations and keep released files
byte-identical. Git can merge two different filenames with the same version;
SQLx keys its ledger by the number, not the filename. The preflight blocks
duplicates and modified/deleted historical files. Do not rename an applied
migration or edit `_sqlx_migrations` to silence a mismatch. If an **already
shipped** fork migration collides with incoming upstream SQL, stop the release:
inventory the deployed ledgers, choose and review a dedicated reconciliation
with the upstream maintainer, and restore-test each supported starting state.
Do not automatically renumber either released history.

## 3. Run the database rehearsal

Run trusted, reviewed migration SQL only. The rehearsal creates its **own**
PostgreSQL cluster, not a database on the server in `DATABASE_URL`. It accepts
only Unix-socket connections in a private temporary directory and stops and
removes the scratch cluster on exit. Run it as a non-root user. Put PostgreSQL
18 (`initdb`, `pg_ctl`, `postgres`, `psql`, `createdb`, `pg_dump`),
`pg_stat_statements`, pgvector and the repo-compatible `sqlx` CLI on that host.
Budget space for two migrated databases. PostgreSQL is not a security sandbox.

```sh
CHECKS=infra/k8s/self-host/upgrade
python3 -m unittest discover -s "$CHECKS"
python3 "$CHECKS/rehearse.py" "$RELEASE" HEAD \
  --seed "$CHECKS/seed.sql" --probe "$CHECKS/probe.sql"
```

The script installs the old schema, seeds two employees, a folder, a filed
document, direct and inherited grants, a room
update, media version reference and search text, and records their values. It
applies the candidate migrations twice, checks the values, then compares the
upgraded schema with a clean candidate install. The shipped fixture expects
the old private document profile; supply an appropriate `--seed` and `--probe`
when upgrading an older release. A probe must return a nonempty, deterministic
result. Add probes for new storage. The script does not copy production data.
It does not check production lock duration, backfill completeness, auth DB
migrations, RustFS bytes, application behavior, or whether images can roll.

## 4. Qualify the actual release before promoting it

1. Record fork/upstream SHAs, image digests, extension versions, enabled
   overlays, applied migration IDs/checksums, runtime grants, and old manifests.
   Mirror build inputs and images before disabling external network access.
2. Restore a protected, consistent backup of MacroDB, the separate Better Auth
   database and **the referenced RustFS object versions** in an isolated staging
   namespace. Use staging-only credentials, a mail sink and no production
   callbacks. Verify that an old-image employee can open a pre-upgrade note
   and its attachment. A Docker image tag is not a data backup.
   To check file bytes, set `PGHOST`, `PGPORT`, `PGUSER`, `PGDATABASE` to the
   restored database and supply read-only storage credentials in
   `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY`. Run
   `python3 verify_media.py --endpoint https://STAGING-RUSTFS --bucket BUCKET --ca CA.pem`
   from this directory with `psql` and `boto3` installed. The default reads
   up to ten finalized references and compares version, length and SHA-256.
   Use `--all` on an isolated restore to check every finalized room media reference.
   Verify pinned versions for other enabled components separately. A bucket
   copy can assign a new version ID even when the bytes match. It does not
   restore the database's reference to the original version. This check does
   not create a backup or check editor permissions.
3. Review migration locks, order and data backfills. On an existing DSS
   route-all or harness installation, remove legacy
   [public defaults](#public-runtime-grants) before applying SQLx. Run SQLx as
   the migration owner and Better Auth's `migrate` against its separate DB.
   Turn off [unused `source_items` maintenance](#optional-soup-listing-projection)
   before reapplying the [runtime SQL grants](../web/documents-grants.sql) and the
   installed components' grant files. Do not grant the application
   migration-owner privileges. Review obsolete grants separately.
4. When old and new binaries can coexist, make additive changes first, roll
   readers/writers, backfill with restartable checkpoints and verify counts.
   Remove old columns/formats in a later release. Otherwise schedule a write
   freeze, drain workers and close active editors before taking the final
   coordinated backup. Reject an upgrade with no tested recovery.
5. Test two employees through the built app under the production egress policy:
   OTP, old and new edits, share/revoke, search and attachment reads. Restart
   pods and reopen pre-upgrade data. Qualify every enabled optional profile; a
   successful login doesn't demonstrate TURN connectivity.
6. Promote only the tested digests with explicit approval. Roll back **images
   alone** only if the old release passed against the migrated schema and
   new writes. Otherwise stop writers and restore the coordinated backup and
   old manifests; writes after the backup require replay or will be lost.
   Do not use `sqlx migrate revert` as a generic rollback. Dragonfly seeds
   are disposable; do not restore them as document history.

## Public runtime grants

The DSS route-all and agent harness logins used to receive DML on future
`public` tables and sequences. Apply their repeatable grant files as the
actual object-creating migration role **before** the next upgrade. They
remove the configured owner's per-schema default ACLs and runtime access to
the migration ledger. They refuse a global or other-owner default ACL
that would still open new objects, or any remaining runtime right to the
ledger. Review those ACLs before proceeding. Run the scripts with `psql -f`
from a copy that preserves the file layout, so `\ir` finds the shared include.

After migrations, grant new objects by name and only to the service that
uses them. Reapplying the component files no longer sweeps `public`. Check
the actual writer and reader logins with the old and new images. Revoking a
default does not revoke privileges on previously created objects.

For a **new** route-all or harness login on an already migrated, qualified
database, run the one-time compatibility bootstrap before other public
object grants for that login:

```sh
psql -X "$OWNER_URL" -v service_role="$SERVICE_ROLE" -v owner_role="$MIGRATION_OWNER" \
  -f infra/k8s/self-host/upgrade/bootstrap-public-compatibility.sql
```

It refuses to reapply to an existing public object ACL. It provisions the
broad compatibility profile for the migration owner's current application
relations, apart from the ledger and extension objects. It is not a
least-privilege inventory; upstream services also use one broad login.
Then apply the installed components' grant files, which cover only private
schemas, functions and the room service login. Do not run the bootstrap during upgrades or use it to expand
an existing role after a migration.

## Optional Soup listing projection

The upstream enable migration `20261118162031_source_items_enable.sql`
installs write triggers even when `SOUP_SOURCE_ITEMS_ENABLED` is off. The
`entity_access` trigger prepares temporary tables before it filters to the
tracked entity kinds. An agent session creation therefore fails on a
restricted harness login without `TEMPORARY`, even though the projection
does not track agent sessions.

If all DSS readers leave `SOUP_SOURCE_ITEMS_ENABLED` off, run the upstream
disable procedure after SQLx and before qualifying or rolling out the
services. Do not grant temporary tables as a workaround for an unused
projection. From the repository root, as the MacroDB migration owner:

```sh
psql -X "$OWNER_URL" -f infra/k8s/self-host/upgrade/disable-source-items.sql
```

The procedure takes brief `SHARE ROW EXCLUSIVE` locks on the five inputs.
Run it in a quiet window. The transaction aborts if it cannot acquire the
locks in time. It changes no user rows or grants, and `source_items_exact()`
must return false afterward. Qualify new AI chats with the actual restricted
harness login and check Home and Drive against canonical reads. To opt in
later, follow the [upstream runbook](../../../../docs/runbooks/source-items.md)
to qualify writer privileges, install the triggers, backfill, and audit
before enabling the read flag.
