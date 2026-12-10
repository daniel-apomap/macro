use super::*;
use crate::domain::channel_find::ChannelFind;
use macro_db_migrator::MACRO_DB_MIGRATIONS;
use uuid::Uuid;

const VIEWER: &str = "macro|viewer@example.com";
const CHANNEL: &str = "c0000000-0000-0000-0000-000000000001";
const PRIVATE: &str = "c0000000-0000-0000-0000-000000000002";
const EMPTY: &str = "c0000000-0000-0000-0000-000000000003";

#[sqlx::test(
    migrator = "MACRO_DB_MIGRATIONS",
    fixtures(path = "../../../fixtures", scripts("document_titles", "channel_find"))
)]
async fn channel_find_counts_and_pages_in_thread_order_with_live_grants(
    pool: PgPool,
) -> anyhow::Result<()> {
    let viewer = MacroUserId::parse_from_str(VIEWER)?.lowercase();
    let service = ChannelFind(PgChannelFind(pool.clone()));
    let mut query = ChannelFindQuery {
        channel_id: CHANNEL.parse()?,
        text: "roadmap",
        case_sensitive: false,
        before: None,
        page_size: 2,
    };
    let first = service.search(&viewer, &query).await?;
    assert_eq!(first.found.total_count, 4);
    let matches = first.found.matches;
    assert_eq!(
        matches
            .iter()
            .map(|hit| hit.id.to_string())
            .collect::<Vec<_>>(),
        [
            "e0000000-0000-0000-0000-000000000004",
            "e0000000-0000-0000-0000-000000000006"
        ]
    );
    assert_eq!(
        matches[1].thread_id,
        Some("e0000000-0000-0000-0000-000000000001".parse()?)
    );
    assert!(
        matches[1]
            .excerpt
            .contains("<macro_em>roadmap</macro_em> in the late reply")
    );

    query.before = first.next;
    assert!(query.before.is_some());
    let rest = service.search(&viewer, &query).await?;
    assert_eq!(rest.found.total_count, 4);
    assert_eq!(
        rest.found
            .matches
            .iter()
            .map(|hit| hit.id.to_string())
            .collect::<Vec<_>>(),
        [
            "e0000000-0000-0000-0000-000000000005",
            "e0000000-0000-0000-0000-000000000001"
        ]
    );
    assert!(rest.next.is_none());
    let cursor = query.before;

    query.before = None;
    query.text = "Roadmap Plan";
    query.case_sensitive = true;
    let phrase = service.search(&viewer, &query).await?;
    assert_eq!(phrase.found.total_count, 1);
    assert_eq!(
        phrase.found.matches[0].excerpt,
        "<macro_em>Roadmap Plan</macro_em>"
    );
    query.text = "%_ [.*]";
    query.case_sensitive = false;
    let punctuation = service.search(&viewer, &query).await?;
    assert_eq!(punctuation.found.total_count, 1);
    assert!(
        punctuation.found.matches[0]
            .excerpt
            .contains("<macro_em>%_ [.*]</macro_em>")
    );
    query.text = "does not occur";
    let empty = service.search(&viewer, &query).await?;
    assert_eq!(empty.found.total_count, 0);
    assert!(empty.found.matches.is_empty() && empty.next.is_none());

    query.channel_id = PRIVATE.parse()?;
    assert!(matches!(
        service.search(&viewer, &query).await,
        Err(ChannelFindError::NotMember)
    ));
    query.channel_id = CHANNEL.parse()?;
    query.text = "roadmap";
    query.before = cursor;
    sqlx::query!(
        "UPDATE comms_message_threads SET deleted_at = now() WHERE root_id = $1",
        "e0000000-0000-0000-0000-000000000001".parse::<Uuid>()?,
    )
    .execute(&pool)
    .await?;
    let after_delete = service.search(&viewer, &query).await?;
    assert_eq!(after_delete.found.total_count, 1);
    assert!(after_delete.found.matches.is_empty() && after_delete.next.is_none());

    sqlx::query!(
        "UPDATE comms_channel_participants SET left_at = now() WHERE user_id = $1 AND channel_id = $2",
        VIEWER,
        query.channel_id,
    )
    .execute(&pool)
    .await?;
    assert!(matches!(
        service.search(&viewer, &query).await,
        Err(ChannelFindError::NotMember)
    ));
    query.before = None;
    assert!(matches!(
        service.search(&viewer, &query).await,
        Err(ChannelFindError::NotMember)
    ));
    Ok(())
}

#[sqlx::test(
    migrator = "MACRO_DB_MIGRATIONS",
    fixtures(path = "../../../fixtures", scripts("document_titles", "channel_find"))
)]
async fn channel_find_never_returns_a_partial_count(pool: PgPool) -> anyhow::Result<()> {
    let viewer = MacroUserId::parse_from_str(VIEWER)?.lowercase();
    let service = ChannelFind(PgChannelFind(pool.clone()));
    let mut query = ChannelFindQuery {
        channel_id: EMPTY.parse()?,
        text: "needle",
        case_sensitive: false,
        before: None,
        page_size: 1,
    };
    let empty = service.search(&viewer, &query).await?;
    assert_eq!(empty.found.total_count, 0);
    sqlx::query!(
        r#"INSERT INTO comms_messages (id, parent_entity_type, parent_entity_id, sender_id, content)
           SELECT ('f1000000-0000-0000-0000-' || lpad(i::text, 12, '0'))::uuid,
                  'channel', $1::uuid::text, $2, 'needle'
           FROM generate_series(1, $3::bigint) i"#,
        query.channel_id,
        VIEWER,
        MAX_CHANNEL_ROWS,
    )
    .execute(&pool)
    .await?;
    let first = service.search(&viewer, &query).await?;
    assert_eq!(first.found.total_count, MAX_CHANNEL_ROWS);
    query.before = first.next;
    assert!(query.before.is_some());
    sqlx::query!(
        "INSERT INTO comms_messages (id, parent_entity_type, parent_entity_id, sender_id, content)
         VALUES ($1, 'channel', $2::uuid::text, $3, 'not a match')",
        Uuid::now_v7(),
        query.channel_id,
        VIEWER,
    )
    .execute(&pool)
    .await?;
    assert!(matches!(
        service.search(&viewer, &query).await,
        Err(ChannelFindError::TooLarge)
    ));

    query.channel_id = CHANNEL.parse()?;
    query.before = None;
    sqlx::query!(
        "INSERT INTO comms_messages (id, parent_entity_type, parent_entity_id, sender_id, content)
         VALUES ($1, 'channel', $2::uuid::text, $3, repeat('x', $4) || 'needle')",
        Uuid::now_v7(),
        query.channel_id,
        VIEWER,
        i32::try_from(MAX_CHANNEL_TEXT_BYTES)?,
    )
    .execute(&pool)
    .await?;
    assert!(matches!(
        service.search(&viewer, &query).await,
        Err(ChannelFindError::TooLarge)
    ));
    Ok(())
}
