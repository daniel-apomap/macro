//! Self-hosted credential encryption with a cluster-held key
//! (`sealed_credentials`) instead of KMS.
use imap_engine_core::{models::*, ports::CredentialCipher};
use sealed_credentials::{Sealed, SealedCipher};
use uuid::Uuid;
use zeroize::Zeroizing;

/// The same purpose KMS binds into its encryption context.
const PURPOSE: &str = "imap-credentials-v1";

/// AES-256-GCM bound to the link (or verification) id and the owner.
///
/// Every failure is `CredentialsUnavailable`: with a local key, a value that
/// does not open means a key file or configuration problem, never one user's
/// damaged credential, so accounts are never parked for reconnect.
pub struct SealedCredentialCipher {
    cipher: SealedCipher,
}

impl SealedCredentialCipher {
    /// Use the installation's key file.
    pub fn new(cipher: SealedCipher) -> Self {
        Self { cipher }
    }
}

#[async_trait::async_trait]
impl CredentialCipher for SealedCredentialCipher {
    async fn encrypt(&self, id: Uuid, owner: &str, value: &Credentials) -> Result<Vec<u8>, Error> {
        let bytes = Zeroizing::new(serde_json::to_vec(value).map_err(|_| Error::Invalid)?);
        if bytes.len() > 4096 {
            return Err(Error::Invalid);
        }
        self.cipher
            .seal(PURPOSE, id, owner, bytes.as_slice())
            .map(|sealed| sealed.to_vec())
            .map_err(|_| Error::CredentialsUnavailable)
    }

    #[tracing::instrument(name = "imap.credentials.decrypt", skip_all, fields(credentials.outcome = tracing::field::Empty), err)]
    async fn decrypt(
        &self,
        id: Uuid,
        owner: &str,
        ciphertext: &[u8],
    ) -> Result<Credentials, Error> {
        let result = Sealed::from_slice(ciphertext)
            .and_then(|sealed| {
                self.cipher
                    .open(PURPOSE, id, owner, &sealed.bytes, sealed.key_id)
            })
            .map_err(|_| Error::CredentialsUnavailable)
            .and_then(|bytes| {
                serde_json::from_slice(bytes.as_slice()).map_err(|_| Error::CredentialsUnavailable)
            });
        tracing::Span::current().record(
            "credentials.outcome",
            if result.is_ok() {
                "available"
            } else {
                "unavailable"
            },
        );
        result
    }
}

#[cfg(test)]
mod test {
    use super::*;

    #[tokio::test]
    async fn credentials_open_only_for_their_link_and_owner() {
        let key = base64::Engine::encode(&base64::engine::general_purpose::STANDARD, [7u8; 32]);
        let cipher = SealedCredentialCipher::new(
            SealedCipher::from_secret_file(&format!(r#"{{"current":1,"keys":{{"1":"{key}"}}}}"#))
                .unwrap(),
        );
        let link = Uuid::now_v7();
        let value: Credentials = serde_json::from_value(serde_json::json!({
            "user_id": "macro|a@example.com",
            "email": "a@example.com",
            "imap": {"endpoint": {"host": "imap.example.com", "port": 993, "tls": "implicit", "username": "a@example.com"}, "password": "p"},
            "smtp": {"endpoint": {"host": "smtp.example.com", "port": 465, "tls": "implicit", "username": "a@example.com"}, "password": "p"},
        }))
        .unwrap();
        let sealed = cipher
            .encrypt(link, "macro|a@example.com", &value)
            .await
            .unwrap();
        let opened = cipher
            .decrypt(link, "macro|a@example.com", &sealed)
            .await
            .unwrap();
        assert_eq!(opened.user_id, value.user_id);
        assert!(matches!(
            cipher.decrypt(link, "macro|b@example.com", &sealed).await,
            Err(Error::CredentialsUnavailable)
        ));
    }
}
