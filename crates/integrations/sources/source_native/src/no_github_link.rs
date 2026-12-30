//! [`GithubAccountLink`] of an installation without GitHub accounts.

use super::{GithubAccountLink, LinkToken};
use integrations_outbound::mcp_servers::models::MacroUserIdStr;
use rootcause::Report;
use uuid::Uuid;

/// Nobody has linked GitHub, and there is no authentication service to ask:
/// a self-hosted workspace signs its members in itself.
pub struct NoGithubLink;

#[async_trait::async_trait]
impl GithubAccountLink for NoGithubLink {
    async fn token(&self, _: &MacroUserIdStr<'static>) -> Result<LinkToken, Report> {
        Ok(LinkToken::NotLinked)
    }

    async fn unlink(&self, _: &MacroUserIdStr<'static>, _: Uuid) -> Result<(), Report> {
        Ok(())
    }
}
