use super::*;

fn member(href: &str, etag: Option<&str>) -> Member {
    Member {
        href: href.into(),
        etag: etag.map(str::to_string),
    }
}

fn stored(entries: &[(&str, Option<&str>)]) -> StoredEtags {
    entries
        .iter()
        .map(|(href, etag)| (href.to_string(), etag.map(str::to_string)))
        .collect()
}

#[test]
fn near_window_members_are_read_first_and_unchanged_ones_not_at_all() {
    let known = stored(&[("/c/a.ics", Some("\"1\"")), ("/c/b.ics", Some("\"1\""))]);
    let near = [member("/c/c.ics", Some("\"1\""))];
    let all = [
        member("/c/a.ics", Some("\"1\"")),
        member("/c/b.ics", Some("\"2\"")),
        member("/c/c.ics", Some("\"1\"")),
        member("/c/d.ics", None),
    ];

    assert_eq!(
        fetch_order(&near, &all, &known),
        ["/c/c.ics", "/c/b.ics", "/c/d.ics"]
    );
}

#[test]
fn a_member_never_fetched_is_read_even_with_the_same_listing() {
    let known = stored(&[("/c/a.ics", None)]);

    assert_eq!(
        fetch_order(&[], &[member("/c/a.ics", Some("\"1\""))], &known),
        ["/c/a.ics"]
    );
}

#[test]
fn omitted_counts_stored_members_a_full_listing_no_longer_names() {
    let known = stored(&[("/c/a.ics", None), ("/c/b.ics", None), ("/c/c.ics", None)]);

    assert_eq!(omitted(&known, &[member("/c/a.ics", None)]), 2);
    assert_eq!(omitted(&known, &[]), 3);
}

#[test]
fn an_empty_listing_of_a_large_calendar_is_held_for_review() {
    let known: StoredEtags = (0..50)
        .map(|index| (format!("/c/{index}.ics"), None))
        .collect();

    assert!(exceeds_round_bound(omitted(&known, &[]), known.len()));
}
