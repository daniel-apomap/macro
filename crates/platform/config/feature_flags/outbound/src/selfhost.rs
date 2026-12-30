//! A self-hosted installation's flags: the ones it lists as on, the same
//! answer for every user and service. It reaches neither PostHog nor flagPig.

use feature_flags_core::{
    FeatureFlags, FlagSnapshot, FlagValue, ServiceContext, ServiceFeatureFlags,
};
use macro_user_id::user_id::MacroUserIdStr;
use rootcause::Report;

#[cfg(test)]
mod test;

/// The installation's list: declared flag keys separated by commas.
pub(crate) const ENABLED_FLAGS_VAR: &str = "FEATURE_FLAGS_ENABLED";

/// The flags an installation switched on; every other flag is off.
#[derive(Clone, Debug, Default)]
pub struct SelfHostedFeatureFlags {
    snapshot: FlagSnapshot,
}

impl SelfHostedFeatureFlags {
    /// The flags `list` names, separated by commas and any whitespace. A key
    /// `feature-flags.json` doesn't declare is refused, so a renamed or
    /// retired flag fails at startup instead of silently reading off.
    pub fn parse(list: &str) -> Result<Self, Report> {
        let keys: Vec<&str> = list
            .split(',')
            .map(str::trim)
            .filter(|key| !key.is_empty())
            .collect();
        let unknown: Vec<&str> = keys
            .iter()
            .copied()
            .filter(|key| !feature_flags_core::flags::DECLARED.contains(key))
            .collect();
        if !unknown.is_empty() {
            return Err(rootcause::report!(
                "{ENABLED_FLAGS_VAR} names flags feature-flags.json doesn't declare: {}",
                unknown.join(", ")
            ));
        }
        Ok(Self {
            snapshot: FlagSnapshot::new(
                keys.into_iter()
                    .map(|key| (key.to_owned(), FlagValue::Boolean(true))),
            ),
        })
    }
}

impl FeatureFlags for SelfHostedFeatureFlags {
    async fn load(&self, _: &MacroUserIdStr<'_>) -> Result<FlagSnapshot, Report> {
        Ok(self.snapshot.clone())
    }
}

impl ServiceFeatureFlags for SelfHostedFeatureFlags {
    async fn load_service(&self, _: ServiceContext) -> Result<FlagSnapshot, Report> {
        Ok(self.snapshot.clone())
    }
}
