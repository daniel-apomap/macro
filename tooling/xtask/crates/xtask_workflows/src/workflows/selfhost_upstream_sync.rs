//! Open a review PR for a clean upstream merge. Never promote or deploy it.

use gh_workflow::expr::typed::{StepHandle, StepOutput, Str, github};
use gh_workflow::{
    Concurrency, Event, Job, Level, Permissions, Schedule, Step, Workflow, WorkflowDispatch,
};

use super::{runners, steps};

const FORK_BRANCH: &str = "fully-self-hosted-macro";

struct ExistingReview {
    pending: StepOutput<Str>,
}

const REVIEW: StepHandle<ExistingReview> = StepHandle::new(
    "review",
    ExistingReview {
        pending: StepOutput::new("review", "pending"),
    },
);

struct MergedBranch {
    name: StepOutput<Str>,
}

const MERGE: StepHandle<MergedBranch> = StepHandle::new(
    "merge",
    MergedBranch {
        name: StepOutput::new("merge", "branch"),
    },
);

pub fn selfhost_upstream_sync() -> Workflow {
    Workflow::new("Self-host upstream sync")
        .on(Event::default()
            .add_schedule(Schedule::new("17 5 * * 1-5"))
            .workflow_dispatch(WorkflowDispatch::default()))
        .concurrency(Concurrency::new("selfhost-upstream-sync").cancel_in_progress(false))
        .add_job(
            "sync",
            Job::default()
                .cond(github().repository().ne("macro-inc/macro"))
                .runs_on(runners::GITHUB_LINUX)
                .timeout_minutes(30u32)
                .permissions(
                    Permissions::default()
                        .contents(Level::Write)
                        .pull_requests(Level::Write),
                )
                .add_step(
                    steps::checkout_action(true, false)
                        .r#ref(FORK_BRANCH)
                        .step(),
                )
                .add_step(
                    Step::new("Check for a sync already in review")
                        .run(
                            r#"open=$(gh pr list --base "$FORK_BRANCH" --state open --json headRefName --jq '[.[] | select(.headRefName | startswith("sync/upstream-"))] | length')
if [ "$open" != 0 ]; then
  echo 'pending=true' >> "$GITHUB_OUTPUT"
fi"#,
                        )
                        .id(REVIEW.id())
                        .shell("bash")
                        .add_env(("GH_TOKEN", github().token()))
                        .add_env(("FORK_BRANCH", FORK_BRANCH)),
                )
                // The merge and its migration checks may read the merged tree.
                // Do not hand them the token used by the publication step.
                .add_step(
                    Step::new("Merge and check the upstream candidate")
                        .run(include_str!("scripts/selfhost_upstream_sync.sh"))
                        .id(MERGE.id())
                        .if_condition(REVIEW.outputs.pending.read().ne("true"))
                        .shell("bash")
                        .add_env(("FORK_BRANCH", FORK_BRANCH)),
                )
                .add_step(
                    Step::new("Publish the candidate for review")
                        .run(
                            r#"gh auth setup-git
git push origin "HEAD:refs/heads/$BRANCH"
gh pr create --base "$FORK_BRANCH" --head "$BRANCH" \
  --title 'chore(selfhost): merge upstream main into the fork' \
  --body 'Includes the current upstream main. Review the workflow preflight output before promoting this branch.'"#,
                        )
                        .if_condition(MERGE.outputs.name.read().starts_with("sync/upstream-"))
                        .shell("bash")
                        .add_env(("GH_TOKEN", github().token()))
                        .add_env(("BRANCH", MERGE.outputs.name.read()))
                        .add_env(("FORK_BRANCH", FORK_BRANCH)),
                ),
        )
}
