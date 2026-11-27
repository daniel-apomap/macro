use super::*;
use models_search::channel::ChannelNameSearchResponseItem;

fn channel_hit(id: u128) -> (Uuid, UnifiedSearchResponseItem) {
    let id = Uuid::from_u128(id);
    (
        id,
        UnifiedSearchResponseItem::Channel(ChannelNameSearchResponseItem {
            metadata: None,
            id,
            owner_id: None,
            channel_type: "private".into(),
            channel_id: id,
            highlight: SearchHighlight::default(),
            score: None,
        }),
    )
}

#[test]
fn an_empty_scan_advances_only_the_source_that_scanned() -> Result<(), StatusCode> {
    let mut cursor = SearchCursor::default();
    let advance_to = Uuid::from_u128(40);
    let mut response = UnifiedSearchResponse::default();
    SearchBatch {
        hits: vec![],
        scanned_through: Some(advance_to),
    }
    .append_to(&mut response.results, &mut cursor.channels, 3);
    cursor.projects = None;

    let encoded = cursor.encode()?;
    let next = SearchCursor::decode(encoded.as_deref())?;
    assert!(response.results.is_empty());
    assert_eq!(next.channels, Some(advance_to));
    assert_eq!(next.documents, Some(Uuid::nil()));
    assert!(next.projects.is_none());
    assert!(next.messages.is_some());
    Ok(())
}

#[test]
fn a_full_page_does_not_drop_an_undisplayed_hit() {
    let mut page = Vec::new();
    let mut cursor = Some(Uuid::nil());
    SearchBatch {
        hits: vec![channel_hit(1), channel_hit(2), channel_hit(3)],
        scanned_through: Some(Uuid::from_u128(40)),
    }
    .append_to(&mut page, &mut cursor, 2);
    assert_eq!(page.len(), 2);
    assert_eq!(cursor, Some(Uuid::from_u128(2)));

    page.clear();
    SearchBatch {
        hits: vec![channel_hit(3)],
        scanned_through: None,
    }
    .append_to(&mut page, &mut cursor, 1);
    assert_eq!(page[0].entity_id(), Uuid::from_u128(3));
    assert_eq!(cursor, None);
}

#[test]
fn an_earlier_source_that_fills_the_page_does_not_consume_later_hits() {
    let mut response = UnifiedSearchResponse::default();
    let mut cursor = SearchCursor::default();
    let mut sources = 2;
    let limit = source_limit(1, response.results.len(), &mut sources);
    SearchBatch {
        hits: vec![channel_hit(7)],
        scanned_through: None,
    }
    .append_to(&mut response.results, &mut cursor.documents, limit);

    let limit = source_limit(1, response.results.len(), &mut sources);
    SearchBatch {
        hits: vec![channel_hit(8)],
        scanned_through: None,
    }
    .append_to(&mut response.results, &mut cursor.channels, limit);
    assert_eq!(response.results.len(), 1);
    assert_eq!(response.results[0].entity_id(), Uuid::from_u128(7));
    assert_eq!(cursor.documents, None);
    assert_eq!(cursor.channels, Some(Uuid::nil()));
}
