//! File-only entry point for offline import Jobs. Uses the same format
//! allowlist and timed LibreOfficeKit child as the hosted worker.
use crate::{
    config::LokPath,
    process::convert::run_lok_conversion,
    utils::{conversion_timeout, get_lok_filter_from_file_types, resolve_file_type},
};
use anyhow::{Context, ensure};
use std::{
    fs::File,
    io::{self, Read},
    path::Path,
};

const MAX_INPUT: u64 = 25 * 1024 * 1024;
const MAX_OUTPUT: u64 = 100 * 1024 * 1024;

#[tokio::main(flavor = "current_thread")]
pub(super) async fn convert(source: &Path, target: &Path) -> anyhow::Result<()> {
    let from = resolve_file_type(None, source.to_str().context("invalid input path")?)?;
    let to = resolve_file_type(None, target.to_str().context("invalid output path")?)?;
    let filter = get_lok_filter_from_file_types(&from, &to)?;
    let lok = LokPath::new()?;
    let scratch = tempfile::tempdir()?;
    let input = scratch.path().join(format!("IN.{}", from.as_str()));
    let output = scratch.path().join(format!("OUT.{}", to.as_str()));

    let source = File::open(source)?;
    ensure!(
        source.metadata()?.is_file(),
        "expected a regular input file"
    );
    let copied = io::copy(&mut source.take(MAX_INPUT + 1), &mut File::create(&input)?)?;
    ensure!(
        (1..=MAX_INPUT).contains(&copied),
        "expected an input of 1 byte to 25 MiB"
    );
    run_lok_conversion(
        "file-job",
        lok.as_ref(),
        input.to_str().context("invalid scratch path")?,
        output.to_str().context("invalid scratch path")?,
        to.as_str(),
        &filter,
        conversion_timeout(&from, &to),
    )
    .await?;

    let converted = File::open(&output)?;
    ensure!(
        (1..=MAX_OUTPUT).contains(&converted.metadata()?.len()),
        "unexpected conversion output size"
    );
    // Stage on the destination filesystem. Never truncate an earlier output
    // or publish a partially copied file, even if the Job is retried.
    let parent = target
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .unwrap_or(Path::new("."));
    let mut staged = tempfile::NamedTempFile::new_in(parent)?;
    io::copy(&mut converted.take(MAX_OUTPUT + 1), &mut staged)?;
    staged.as_file().sync_all()?;
    staged.persist_noclobber(target)?;
    Ok(())
}
