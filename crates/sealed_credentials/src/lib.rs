//! A cluster-held AES-256-GCM cipher for provider credentials in self-hosted
//! installations without KMS.
//!
//! Each service keeps its own key file (for example `imap-credential-keys`
//! for mail and `caldav-credential-keys` for calendar) in its Secret volume:
//!
//! ```json
//! {"current": 1, "keys": {"1": "<32 random bytes, standard base64>"}}
//! ```
//!
//! A sealed value is bound to its purpose, object id and owner through the
//! AEAD's associated data, so a value copied to another row or owner does not
//! open. Rotation adds a key, switches `current` and re-seals old values;
//! a value names the key that sealed it.

#![deny(missing_docs)]

use std::{collections::BTreeMap, fmt};

use aes_gcm::{
    Aes256Gcm, Nonce,
    aead::{Aead, AeadCore, KeyInit, OsRng, Payload},
};
use base64::{Engine, engine::general_purpose::STANDARD};
use sha2::{Digest, Sha256};
use uuid::Uuid;
use zeroize::Zeroizing;

#[cfg(test)]
mod test;

/// Format of [`Sealed::bytes`].
const VERSION: u8 = 1;
const NONCE_BYTES: usize = 12;
const AAD_PREFIX: &[u8] = b"macro-sealed-v1\0";

/// Why sealing or opening failed. It never carries key or plaintext bytes.
#[derive(Debug, thiserror::Error, PartialEq, Eq)]
pub enum CipherError {
    /// The key file is not the documented JSON, or a key is not 32 bytes.
    #[error("the credential key file is invalid")]
    InvalidKeyFile,
    /// The value names a key this installation does not hold.
    #[error("the credential key is not configured")]
    UnknownKey,
    /// The value is malformed, or it does not open with this key, purpose,
    /// object and owner.
    #[error("the sealed credential does not open")]
    Unreadable,
    /// The AEAD refused to seal.
    #[error("the credential could not be sealed")]
    Seal,
}

/// A sealed value and the key that sealed it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Sealed {
    /// The key id from the key file.
    pub key_id: u8,
    /// `version (1) || nonce (12) || ciphertext and tag`.
    pub bytes: Vec<u8>,
}

impl Sealed {
    /// One self-describing byte string: `key_id || bytes`, for stores that
    /// keep a single column.
    pub fn to_vec(&self) -> Vec<u8> {
        let mut value = Vec::with_capacity(self.bytes.len() + 1);
        value.push(self.key_id);
        value.extend_from_slice(&self.bytes);
        value
    }

    /// The inverse of [`Sealed::to_vec`].
    pub fn from_slice(value: &[u8]) -> Result<Self, CipherError> {
        let (key_id, bytes) = value.split_first().ok_or(CipherError::Unreadable)?;
        Ok(Self {
            key_id: *key_id,
            bytes: bytes.to_vec(),
        })
    }
}

#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct KeyFile {
    current: u8,
    keys: BTreeMap<u8, String>,
}

/// The installation's credential keys.
pub struct SealedCipher {
    keys: BTreeMap<u8, Zeroizing<[u8; 32]>>,
    current: u8,
}

impl fmt::Debug for SealedCipher {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("SealedCipher")
            .field("key_ids", &self.keys.keys().collect::<Vec<_>>())
            .field("current", &self.current)
            .finish()
    }
}

fn aad(purpose: &str, object_id: Uuid, owner: &str) -> Vec<u8> {
    let owner = Sha256::digest(owner.as_bytes());
    let mut aad = Vec::with_capacity(AAD_PREFIX.len() + purpose.len() + 36 + 64 + 2);
    aad.extend_from_slice(AAD_PREFIX);
    aad.extend_from_slice(purpose.as_bytes());
    aad.push(0);
    aad.extend_from_slice(object_id.hyphenated().to_string().as_bytes());
    aad.push(0);
    for byte in owner {
        aad.extend_from_slice(format!("{byte:02x}").as_bytes());
    }
    aad
}

impl SealedCipher {
    /// Read the key file. `current` must name one of `keys`.
    pub fn from_secret_file(contents: &str) -> Result<Self, CipherError> {
        let file: KeyFile =
            serde_json::from_str(contents.trim()).map_err(|_| CipherError::InvalidKeyFile)?;
        let keys = file
            .keys
            .into_iter()
            .map(|(id, encoded)| {
                let decoded = Zeroizing::new(
                    STANDARD
                        .decode(encoded.trim())
                        .map_err(|_| CipherError::InvalidKeyFile)?,
                );
                let key: [u8; 32] = decoded
                    .as_slice()
                    .try_into()
                    .map_err(|_| CipherError::InvalidKeyFile)?;
                Ok((id, Zeroizing::new(key)))
            })
            .collect::<Result<BTreeMap<_, _>, CipherError>>()?;
        if !keys.contains_key(&file.current) {
            return Err(CipherError::InvalidKeyFile);
        }
        Ok(Self {
            keys,
            current: file.current,
        })
    }

    /// The key new values are sealed with.
    pub fn current_key_id(&self) -> u8 {
        self.current
    }

    /// Seal `plaintext` for `purpose`, `object_id` and `owner` with the
    /// current key.
    pub fn seal(
        &self,
        purpose: &'static str,
        object_id: Uuid,
        owner: &str,
        plaintext: &[u8],
    ) -> Result<Sealed, CipherError> {
        let key = self
            .keys
            .get(&self.current)
            .ok_or(CipherError::UnknownKey)?;
        let cipher = Aes256Gcm::new_from_slice(key.as_slice()).map_err(|_| CipherError::Seal)?;
        let nonce = Aes256Gcm::generate_nonce(&mut OsRng);
        let ciphertext = cipher
            .encrypt(
                &nonce,
                Payload {
                    msg: plaintext,
                    aad: &aad(purpose, object_id, owner),
                },
            )
            .map_err(|_| CipherError::Seal)?;
        let mut bytes = Vec::with_capacity(1 + NONCE_BYTES + ciphertext.len());
        bytes.push(VERSION);
        bytes.extend_from_slice(&nonce);
        bytes.extend_from_slice(&ciphertext);
        Ok(Sealed {
            key_id: self.current,
            bytes,
        })
    }

    /// Open a value sealed for exactly this purpose, object and owner.
    pub fn open(
        &self,
        purpose: &'static str,
        object_id: Uuid,
        owner: &str,
        sealed: &[u8],
        key_id: u8,
    ) -> Result<Zeroizing<Vec<u8>>, CipherError> {
        let key = self.keys.get(&key_id).ok_or(CipherError::UnknownKey)?;
        let (version, rest) = sealed.split_first().ok_or(CipherError::Unreadable)?;
        if *version != VERSION || rest.len() < NONCE_BYTES {
            return Err(CipherError::Unreadable);
        }
        let (nonce, ciphertext) = rest.split_at(NONCE_BYTES);
        let nonce: [u8; NONCE_BYTES] = nonce.try_into().map_err(|_| CipherError::Unreadable)?;
        let cipher =
            Aes256Gcm::new_from_slice(key.as_slice()).map_err(|_| CipherError::Unreadable)?;
        cipher
            .decrypt(
                &Nonce::from(nonce),
                Payload {
                    msg: ciphertext,
                    aad: &aad(purpose, object_id, owner),
                },
            )
            .map(Zeroizing::new)
            .map_err(|_| CipherError::Unreadable)
    }
}
