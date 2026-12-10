#[cfg(test)]
pub use MockSecretsManagerClient as SecretsManager;
#[cfg(not(test))]
pub use SecretsManagerClient as SecretsManager;
use aws_sdk_secretsmanager as secretsmanager;
#[allow(unused_imports)]
use mockall::automock;
pub use remote_env_var::{LocalOrRemoteSecret, OptionalLocalOrRemoteSecret, SecretManager};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use thiserror::Error;

#[derive(Clone, Debug)]
pub struct SecretsManagerClient {
    source: SecretSource,
}

#[derive(Clone, Debug)]
enum SecretSource {
    Aws(secretsmanager::Client),
    Directory(PathBuf),
}

#[derive(Debug, Error)]
pub enum SecretErr {
    #[error("{0:?}")]
    AwsErr(#[from] aws_sdk_secretsmanager::Error),
    #[error("The secret did not exist in aws")]
    NotPresent,
    #[error(
        "the secrets directory must be absolute and the key must be a single non-hidden filename"
    )]
    InvalidPath,
    #[error("could not read mounted secret")]
    Read(#[source] std::io::Error),
}

#[cfg_attr(test, automock)]
impl SecretsManagerClient {
    pub fn new(inner: secretsmanager::Client) -> Self {
        let source = match macro_env_var::maybe_read_env("MACRO_SECRETS_DIRECTORY") {
            Some(dir) => SecretSource::Directory(dir.into()),
            None => SecretSource::Aws(inner),
        };
        Self { source }
    }
}

async fn mounted_secret(dir: &Path, name: &str) -> Result<Arc<str>, SecretErr> {
    // Kubernetes projects keys through symlinks inside the operator-controlled
    // mount. Never treat a supplied secret name as a path into the filesystem.
    if !dir.is_absolute()
        || name.is_empty()
        || name.starts_with('.')
        || !name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'))
    {
        return Err(SecretErr::InvalidPath);
    }
    let value = tokio::fs::read_to_string(dir.join(name))
        .await
        .map_err(SecretErr::Read)?;
    Ok(Arc::from(value))
}

impl SecretManager for SecretsManagerClient {
    type Err = SecretErr;

    #[tracing::instrument(err, skip(self, var), fields(self = %std::any::type_name_of_val(self), var = %std::any::type_name_of_val(&var)))]
    async fn get_secret_value<T: AsRef<str> + Send>(&self, var: T) -> Result<Arc<str>, SecretErr> {
        let inner = match &self.source {
            SecretSource::Directory(dir) => return mounted_secret(dir, var.as_ref()).await,
            SecretSource::Aws(inner) => inner,
        };
        let result = inner
            .get_secret_value()
            .secret_id(var.as_ref())
            .send()
            .await
            .map_err(aws_sdk_secretsmanager::Error::from)?;

        if let Some(secret_string) = result.secret_string() {
            return Ok(Arc::from(secret_string));
        }

        Err(SecretErr::NotPresent)
    }
}

#[cfg(test)]
mod test;
