use std::collections::HashMap;

use macro_user_id::{lowercased::Lowercase, user_id::MacroUserId};
use models_properties::{
    service::property_definition::PropertyDefinition,
    shared::{DataType, EntityType, PropertyOwner},
};
use sqlx::PgConnection;

use super::database_error;
use crate::domain::postgres::{
    PostgresSearchError, ScannedItem, SearchProperty, SearchQuery, TASK_PROPERTIES,
};

#[tracing::instrument(
    name = "search.postgres.properties",
    skip_all,
    fields(search.property_hit_count = tracing::field::Empty),
    err
)]
pub(super) async fn read_properties(
    tx: &mut PgConnection,
    viewer: &MacroUserId<Lowercase<'_>>,
    query: &SearchQuery,
    items: &mut [ScannedItem],
) -> Result<(), PostgresSearchError> {
    let (entity_ids, entity_types): (Vec<_>, Vec<_>) = items
        .iter()
        .filter(|row| {
            query.properties.needs_properties(&row.item) && row.text_match(&query.text).is_some()
        })
        .filter_map(|row| Some((row.item.id.to_string(), row.item.property_entity_type()?)))
        .unzip();
    if entity_ids.is_empty() {
        return Ok(());
    }
    tracing::Span::current().record("search.property_hit_count", entity_ids.len() as i64);

    let mut by_entity: HashMap<_, Vec<_>> = HashMap::new();
    let rows = sqlx::query_file!(
        "src/outbound/postgres/properties.sql",
        viewer.as_ref(),
        &entity_ids,
        &entity_types as &[EntityType],
        &query.properties.definition_ids(),
        &query.properties.tag_ids,
        TASK_PROPERTIES,
    )
    .fetch_all(tx)
    .await
    .map_err(database_error)?;
    for row in rows {
        // An unreadable value must not satisfy `has_date: false` or affect
        // other hits in this page. Do not log the stored value.
        let Ok(value) = row
            .value
            .filter(|value| !value.is_null())
            .map(serde_json::from_value)
            .transpose()
        else {
            continue;
        };
        by_entity
            .entry((row.entity_id, row.entity_type))
            .or_default()
            .push(SearchProperty {
                assignment_id: row.assignment_id,
                definition: PropertyDefinition {
                    id: row.definition_id,
                    owner: PropertyOwner::from_optional_ids(
                        row.team_id,
                        row.user_id,
                        None,
                        row.is_system,
                    ),
                    display_name: row.display_name,
                    data_type: row.data_type,
                    is_multi_select: row.is_multi_select,
                    specific_entity_type: row.specific_entity_type,
                    created_at: row.created_at,
                    updated_at: row.updated_at,
                    is_system: row.is_system,
                    is_metadata: false,
                },
                value,
            });
    }
    for row in items {
        if let Some(kind) = row.item.property_entity_type()
            && let Some(properties) = by_entity.remove(&(row.item.id.to_string(), kind))
        {
            row.properties = properties;
        }
    }
    Ok(())
}
