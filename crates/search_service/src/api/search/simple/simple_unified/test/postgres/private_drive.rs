use super::*;
use crate::{PrivateDriveSearchStore, api::search::simple::simple_unified::postgres};
use axum::http::HeaderMap;
use macro_authorization::CredentialOrigin;

const PDF: &str = "f1000000-0000-0000-0000-000000000001";

async fn search_as(
    ctx: &SearchHandlerState,
    id: &str,
    origin: CredentialOrigin,
    headers: &HeaderMap,
    query: &str,
    search_on: &str,
) -> anyhow::Result<UnifiedSearchResponse> {
    let mut user = caller(origin);
    user.macro_user_id = macro_user_id::user_id::MacroUserIdStr::try_from(id.to_owned())?;
    user.user_context.user_id = id.to_owned();
    let request = serde_json::from_value(json!({
        "query": query, "search_on": search_on, "match_type": "partial",
        "filters": { "document_filters": { "is_email_attachment": false } }
    }))?;
    Ok(postgres::search_unified(
        ctx,
        &user,
        SearchPaginationParams {
            page: None,
            page_size: Some(100),
            cursor: None,
        },
        request,
        headers,
    )
    .await?)
}

async fn body_search(
    ctx: &SearchHandlerState,
    viewer: &str,
) -> anyhow::Result<UnifiedSearchResponse> {
    search_as(
        ctx,
        viewer,
        CredentialOrigin::Session,
        &HeaderMap::new(),
        "fixturetoken",
        "content",
    )
    .await
}

#[sqlx::test(
    migrator = "MACRO_DB_MIGRATIONS",
    fixtures(
        path = "../../../../../../../fixtures",
        scripts("document_titles", "private_drive_search_text")
    )
)]
async fn only_current_projected_text_matches_for_a_current_human_viewer(
    pool: PgPool,
) -> anyhow::Result<()> {
    let mut ctx = unreachable_state(one_at_a_time());
    ctx.opensearch_client = None;
    ctx.crm_db = pool.clone();
    let store = PrivateDriveSearchStore {
        origin: "https://objects.example.test".into(),
        bucket: "fixture".into(),
    };
    let headers = HeaderMap::new();
    assert!(names(&body_search(&ctx, OWNER).await?).is_empty());
    ctx.private_drive_search_store = Some(store);
    let response = body_search(&ctx, OWNER).await?;
    assert_eq!(names(&response), ["Fixture PDF", "Fixture DOCX"]);
    for hit in response.results {
        let UnifiedSearchResponseItem::Document(document) = hit else {
            panic!("expected a document");
        };
        let excerpt = &document.extra.document_search_results[0];
        assert!(excerpt.raw_content.is_none());
        assert_eq!(excerpt.highlight.content.len(), 1);
        assert!(excerpt.highlight.content[0].contains("fixturetoken"));
    }
    assert!(names(&body_search(&ctx, VIEWER).await?).is_empty());

    sqlx::query!(
        r#"INSERT INTO entity_access (entity_id, entity_type, source_id, source_type, access_level)
           VALUES ($1::uuid, 'document', $2, 'user', 'view')"#,
        uuid::Uuid::parse_str(PDF)?,
        VIEWER,
    )
    .execute(&pool)
    .await?;
    assert_eq!(names(&body_search(&ctx, VIEWER).await?), ["Fixture PDF"]);
    assert!(
        names(
            &search_as(
                &ctx,
                VIEWER,
                CredentialOrigin::Internal,
                &headers,
                "fixturetoken",
                "content"
            )
            .await?
        )
        .is_empty()
    );
    let mut program = HeaderMap::new();
    program.insert("x-macro-code-execution", "1".parse()?);
    assert!(
        names(
            &search_as(
                &ctx,
                VIEWER,
                CredentialOrigin::Session,
                &program,
                "fixturetoken",
                "content"
            )
            .await?
        )
        .is_empty()
    );
    sqlx::query!(
        r#"UPDATE "User" SET "isAgent" = true WHERE id = $1"#,
        VIEWER
    )
    .execute(&pool)
    .await?;
    assert!(names(&body_search(&ctx, VIEWER).await?).is_empty());
    sqlx::query!(
        r#"UPDATE "User" SET "isAgent" = false WHERE id = $1"#,
        VIEWER
    )
    .execute(&pool)
    .await?;
    sqlx::query!("DELETE FROM entity_access WHERE source_id = $1", VIEWER)
        .execute(&pool)
        .await?;
    assert!(names(&body_search(&ctx, VIEWER).await?).is_empty());

    sqlx::query!(
        r#"INSERT INTO "DocumentInstance" ("documentId", sha) VALUES ($1, 'replacement')"#,
        PDF,
    )
    .execute(&pool)
    .await?;
    assert_eq!(names(&body_search(&ctx, OWNER).await?), ["Fixture DOCX"]);
    assert_eq!(
        names(
            &search_as(
                &ctx,
                OWNER,
                CredentialOrigin::Session,
                &headers,
                "fixture -fixturetoken",
                "name_content"
            )
            .await?
        ),
        ["Fixture PDF"]
    );
    sqlx::query!(
        "UPDATE private_drive_file_versions SET preview_version = 'preview-v2' WHERE file_type = 'docx'",
    ).execute(&pool).await?;
    assert!(names(&body_search(&ctx, OWNER).await?).is_empty());
    Ok(())
}
