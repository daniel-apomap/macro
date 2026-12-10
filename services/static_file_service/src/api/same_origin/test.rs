use super::*;
use crate::config::{StaticFileServiceDynamodbTableName, StaticStorageBucket};
use crate::service::private_reads::Purpose;
use crate::service::s3::client::S3Client;
use axum::http::Request;
use macro_auth::InternalApiKey;
use macro_authorization_core::models::InternalAuthConfig;
use macro_authorization_outbound::MacroAuthJwtValidator;
use macro_db_migrator::MACRO_DB_MIGRATIONS;
use sqlx::PgPool;
use tower::ServiceExt;

fn reservation(content_length: Option<i64>) -> PendingUpload {
    PendingUpload {
        owner_id: "macro|owner@example.com".to_string(),
        content_type: "image/png".to_string(),
        content_length,
        s3_key: "file/0".to_string(),
        sha256: None,
        created_at: Utc::now(),
        purpose: Some(Purpose::Private.as_str().into()),
        profile_subject: None,
    }
}

#[test]
fn an_upload_must_match_the_reserved_type_and_size() {
    assert!(check_upload(&reservation(Some(3)), Some("image/png"), 3).is_ok());
    assert!(check_upload(&reservation(None), Some("image/png"), 3).is_ok());

    for (content_type, len) in [
        (Some("text/html"), 3),
        (None, 3),
        (Some("image/png"), 4),
        (Some("image/png"), 0),
    ] {
        let refused = check_upload(&reservation(Some(3)), content_type, len).unwrap_err();
        assert_eq!(
            refused.status(),
            StatusCode::FORBIDDEN,
            "{content_type:?} {len}"
        );
    }
}

fn value<'a>(
    headers: &'a [(header::HeaderName, HeaderValue)],
    name: &header::HeaderName,
) -> Option<&'a str> {
    headers
        .iter()
        .find(|(header, _)| header == name)
        .map(|(_, value)| value.to_str().unwrap())
}

#[test]
fn only_known_media_render_inline_and_every_file_is_sandboxed() {
    let image = file_headers("image/png").unwrap();
    assert_eq!(value(&image, &header::CONTENT_DISPOSITION), None);

    for content_type in [
        "text/html",
        "image/svg+xml",
        "application/pdf",
        "application/octet-stream",
    ] {
        let headers = file_headers(content_type).unwrap();
        assert_eq!(
            value(&headers, &header::CONTENT_DISPOSITION),
            Some("attachment"),
            "{content_type}"
        );
    }
    for headers in [image, file_headers("text/html").unwrap()] {
        assert_eq!(
            value(&headers, &header::X_CONTENT_TYPE_OPTIONS),
            Some("nosniff")
        );
        assert_eq!(
            value(&headers, &header::CONTENT_SECURITY_POLICY),
            Some("sandbox; default-src 'none'")
        );
    }
}

/// Run against an explicitly configured disposable private bucket and MacroDB.
#[ignore = "requires a local private object store and TEST_STATIC_STORAGE_BUCKET"]
#[sqlx::test(migrator = "MACRO_DB_MIGRATIONS")]
async fn private_store_checks_all_read_routes_after_revocation(pool: PgPool) -> anyhow::Result<()> {
    let bucket = macro_env_var::read_env("TEST_STATIC_STORAGE_BUCKET")?;
    let endpoint: Uri = macro_aws_config::s3_endpoint()
        .context("set AWS_ENDPOINT_URL_S3 to a disposable local object store")?
        .parse()?;
    let host = endpoint.host().context("missing local object store host")?;
    ensure!(
        host == "localhost" || host == "127.0.0.1" || !host.contains('.'),
        "use a local object store, not an external hostname"
    );
    let jwt = JwtValidationArgs::new_testing();
    let auth = MacroAuthorizationState::new(Arc::new(AuthorizationService::new(
        MacroAuthJwtValidator::new(jwt.clone()),
        InternalAuthConfig {
            api_key: "test-internal-key".into(),
            default_user_id: Some(crate::api::MACRO_INTERNAL_USER_ID.into()),
        },
        macro_authorization_core::ports::NoBotAuthorizer,
        macro_authorization_core::ports::NoUserApiKeyAuthorizer,
    )));
    let public_url = Arc::new(StaticFilePublicUrl::from_static(
        "https://workspace.example.test/static-file",
    ));
    let metadata = PgMetadataClient::new(pool.clone());
    let repository = PgReadRepository::new(pool.clone(), public_url.as_ref().as_ref());
    let access = EntityAccessServiceImpl::new(
        PgAccessRepository::new(pool.clone()).with_fresh_memberships(),
    );
    let objects = macro_aws_config::s3_client().await;
    let reads = Arc::new(PrivateFileReads::new(repository, access));
    let files = Arc::new(SameOriginFiles {
        internal_url: "http://localhost:8080".into(),
        metadata: metadata.clone(),
        reads,
        objects: objects.clone(),
        bucket: bucket.clone(),
        uploads: Semaphore::new(CONCURRENT_UPLOADS),
    });
    let aws = macro_aws_config::get_macro_aws_config().await;
    let state = AppState {
        metadata_client: MetadataClient::Postgres(metadata),
        storage_client: Arc::new(S3Client::new(objects, bucket)),
        sqs_client: aws_sdk_sqs::Client::new(&aws),
        config: Arc::new(Config {
            environment: Environment::Local,
            port: 0,
            static_file_service_dynamodb_table_name:
                StaticFileServiceDynamodbTableName::new_testing("unused"),
            static_storage_bucket: StaticStorageBucket::new_testing("unused"),
            internal_api_key: InternalApiKey::Comptime("test-internal-key"),
            static_file_metadata_backend: MetadataBackend::Postgres,
            database_url: datastore_env_vars::DatabaseUrl::Comptime("postgres://unused"),
        }),
        public_url,
        authorization_state: auth.clone(),
        same_origin: Some(files.clone()),
    };
    let app = crate::api::app(state, jwt.clone()).merge(router(files, auth, jwt));
    let owner = "macro|owner@example.com";
    let viewer = "macro|viewer@example.com";
    let request =
        |method: &'static str, path: String, user: Option<&str>, body, content_type, range| {
            let mut builder = Request::builder().method(method).uri(path);
            if let Some(user) = user {
                builder = builder
                    .header("x-internal-auth-key", "test-internal-key")
                    .header("x-internal-macro-user-id", user);
            }
            if let Some(content_type) = content_type {
                builder = builder.header(header::CONTENT_TYPE, content_type);
            }
            if let Some(range) = range {
                builder = builder.header(header::RANGE, range);
            }
            app.clone().oneshot(builder.body(body).unwrap())
        };
    let reserved = request(
        "PUT",
        "/internal/file".into(),
        Some(owner),
        Body::from(r#"{"file_name":"sample.txt","content_type":"text/plain","content_length":5}"#),
        Some("application/json"),
        None,
    )
    .await?;
    assert_eq!(reserved.status(), StatusCode::OK);
    let response: serde_json::Value =
        serde_json::from_slice(&axum::body::to_bytes(reserved.into_body(), 4096).await?)?;
    let id = response["id"].as_str().context("file id")?;
    let upload = format!("/upload/{id}");
    for (actor, body, expected) in [
        (viewer, "abcde", StatusCode::NOT_FOUND),
        (owner, "abcde", StatusCode::OK),
        (owner, "abcde", StatusCode::OK),
        (owner, "other", StatusCode::CONFLICT),
    ] {
        let result = request(
            "PUT",
            upload.clone(),
            Some(actor),
            Body::from(body),
            Some("text/plain"),
            None,
        )
        .await?;
        assert_eq!(result.status(), expected);
    }

    sqlx::raw_sql(
        r#"
        ALTER TABLE comms_attachments ENABLE TRIGGER workspace_static_message_file;
        INSERT INTO comms_channels (id, name, channel_type, owner_id)
        VALUES ('10000000-0000-7000-8000-000000000001', 'Original', 'private', 'macro|owner@example.com');
        INSERT INTO comms_channel_participants (channel_id, user_id, role) VALUES
            ('10000000-0000-7000-8000-000000000001', 'macro|owner@example.com', 'owner'),
            ('10000000-0000-7000-8000-000000000001', 'macro|viewer@example.com', 'member');
        INSERT INTO comms_messages (id, sender_id, content, parent_entity_type, parent_entity_id)
        VALUES ('20000000-0000-7000-8000-000000000001', 'macro|owner@example.com', '', 'channel',
                '10000000-0000-7000-8000-000000000001');
        "#,
    )
    .execute(&pool)
    .await?;
    sqlx::query!(
        r#"INSERT INTO comms_attachments (id, message_id, entity_type, entity_id)
           VALUES ($1, '20000000-0000-7000-8000-000000000001', 'static/image', $2)"#,
        Uuid::now_v7(),
        id
    )
    .execute(&pool)
    .await?;

    let download = format!("/file/{id}?size=320");
    let metadata = format!("/api/file/metadata/{id}");
    let alternate = format!("/internal/file/{id}/presigned-url");
    let result = request(
        "GET",
        format!("/file/{id}?%6dacro-api-token=a.b.c"),
        None,
        Body::empty(),
        None,
        None,
    )
    .await?;
    assert_eq!(result.status(), StatusCode::UNAUTHORIZED);
    assert_eq!(result.headers()[header::CACHE_CONTROL], "private, no-store");
    let result = request(
        "GET",
        download.clone(),
        Some(viewer),
        Body::empty(),
        None,
        Some("bytes=1-3"),
    )
    .await?;
    assert_eq!(result.status(), StatusCode::PARTIAL_CONTENT);
    assert_eq!(result.headers()[header::CONTENT_RANGE], "bytes 1-3/5");
    assert_eq!(result.headers()[header::CACHE_CONTROL], "private, no-store");
    assert_eq!(axum::body::to_bytes(result.into_body(), 5).await?, "bcd");
    let result = request(
        "HEAD",
        download.clone(),
        Some(viewer),
        Body::empty(),
        None,
        None,
    )
    .await?;
    assert_eq!(result.status(), StatusCode::OK);
    assert_eq!(result.headers()[header::CONTENT_LENGTH], "5");
    let result = request(
        "GET",
        metadata.clone(),
        Some(viewer),
        Body::empty(),
        None,
        None,
    )
    .await?;
    assert_eq!(result.status(), StatusCode::OK);
    assert_eq!(result.headers()[header::CACHE_CONTROL], "private, no-store");
    let result = request(
        "GET",
        alternate.clone(),
        Some(viewer),
        Body::empty(),
        None,
        None,
    )
    .await?;
    assert_eq!(result.status(), StatusCode::OK);
    assert_eq!(
        axum::body::to_bytes(result.into_body(), 4096).await?,
        format!("https://workspace.example.test/static-file/file/{id}")
    );

    sqlx::query!(
        r#"UPDATE comms_channel_participants SET left_at = now()
           WHERE channel_id = '10000000-0000-7000-8000-000000000001'
             AND user_id = 'macro|viewer@example.com'"#,
    )
    .execute(&pool)
    .await?;
    for (method, path, range) in [
        ("GET", download.clone(), Some("bytes=1-3")),
        ("HEAD", download, None),
        ("GET", metadata, None),
        ("GET", alternate, None),
    ] {
        let result = request(method, path, Some(viewer), Body::empty(), None, range).await?;
        assert_eq!(result.status(), StatusCode::NOT_FOUND);
        assert_eq!(result.headers()[header::CACHE_CONTROL], "private, no-store");
    }
    let result = request(
        "DELETE",
        format!("/internal/file/{id}"),
        Some(owner),
        Body::empty(),
        None,
        None,
    )
    .await?;
    assert_eq!(result.status(), StatusCode::OK);
    Ok(())
}
