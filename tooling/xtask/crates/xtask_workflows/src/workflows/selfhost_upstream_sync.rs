//! Open a review PR for a clean upstream merge. Never promote or deploy it.

use gh_workflow::expr::typed::github;
use gh_workflow::{
    Concurrency, Event, Job, Level, Permissions, Schedule, Step, Workflow, WorkflowDispatch,
};

use super::{runners, steps};

const FORK_BRANCH: &str = "fully-self-hosted-macro";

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
                    Step::new("Open a review pull request for a clean sync")
                        .run(include_str!("scripts/selfhost_upstream_sync.sh"))
                        .shell("bash")
                        .add_env(("GH_TOKEN", github().token()))
                        .add_env(("FORK_BRANCH", FORK_BRANCH)),
                ),
        )
}
