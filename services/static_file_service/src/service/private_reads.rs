//! Read policy for files in the private workspace. All representations of a
//! file use this policy, never a storage URL that outlives the decision.

use super::dynamodb::model::MetadataObject;
use entity_access::domain::{
    models::{AccessError, AccessLevel, EntityType, ViewAccessLevel},
    ports::EntityAccessService,
};
use macro_user_id::user_id::MacroUserIdStr;
use std::future::Future;
use uuid::Uuid;

#[derive(Clone, Copy)]
pub enum Purpose {
    Private,
    ProfilePicture(Uuid),
}

impl Purpose {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Private => "private",
            Self::ProfilePicture(_) => "profile_picture",
        }
    }

    pub fn profile_subject(self) -> Option<Uuid> {
        match self {
            Self::Private => None,
            Self::ProfilePicture(subject) => Some(subject),
        }
    }

    pub fn accepts(self, content_type: &str) -> bool {
        matches!(self, Self::Private)
            || matches!(
                content_type,
                "image/png" | "image/jpeg" | "image/gif" | "image/webp" | "image/avif"
            )
    }
}

pub enum FileAudience {
    Uploader,
    UnpublishedProfilePicture(Uuid),
    CurrentProfilePicture,
    Parent(EntityType, String),
    Nobody,
}

pub struct ReadRecord {
    pub metadata: MetadataObject,
    pub audience: FileAudience,
}

pub trait ReadRepository {
    fn read_record(
        &self,
        id: Uuid,
    ) -> impl Future<Output = anyhow::Result<Option<ReadRecord>>> + Send;
}

pub struct PrivateFileReads<R, A> {
    repository: R,
    access: A,
}

impl<R: ReadRepository, A: EntityAccessService> PrivateFileReads<R, A> {
    pub fn new(repository: R, access: A) -> Self {
        Self { repository, access }
    }

    #[tracing::instrument(skip_all, fields(file_id), err)]
    pub async fn read(
        &self,
        file_id: &str,
        actor: &MacroUserIdStr<'_>,
        subject: Option<Uuid>,
    ) -> anyhow::Result<Option<MetadataObject>> {
        // Use the canonical spelling everywhere, including the generated URL.
        let Ok(id) = Uuid::parse_str(file_id) else {
            return Ok(None);
        };
        if id.to_string() != file_id {
            return Ok(None);
        }

        let Some(record) = self.repository.read_record(id).await? else {
            return Ok(None);
        };

        let allowed = match record.audience {
            FileAudience::Uploader => record.metadata.owner_id == actor.as_ref(),
            FileAudience::UnpublishedProfilePicture(owner) => {
                subject == Some(owner) && record.metadata.owner_id == actor.as_ref()
            }
            FileAudience::CurrentProfilePicture => true,
            // The private channel message routes require active participation,
            // even where hosted channel previews grant wider access.
            FileAudience::Parent(EntityType::Channel, parent_id) if record.metadata.is_uploaded => {
                self.access
                    .get_access_level(Some(actor), &parent_id, EntityType::Channel)
                    .await?
                    .is_some_and(|level| level >= AccessLevel::View)
            }
            FileAudience::Parent(entity_type, parent_id) if record.metadata.is_uploaded => {
                match self
                    .access
                    .generate_entity_access_receipt::<ViewAccessLevel>(
                        actor,
                        None,
                        &parent_id,
                        entity_type,
                    )
                    .await
                {
                    Ok(_) => true,
                    Err(
                        AccessError::Unauthorized
                        | AccessError::UnauthorizedWithMessage(_)
                        | AccessError::NotFound(_)
                        | AccessError::BadRequest(_),
                    ) => false,
                    Err(error) => return Err(error.into()),
                }
            }
            FileAudience::Parent(..) | FileAudience::Nobody => false,
        };
        Ok(allowed.then_some(record.metadata))
    }
}
