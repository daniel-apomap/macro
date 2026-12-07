use super::*;

// The folded SUMMARY continues with one space, then a second space that
// belongs to the text.
const FOLDED: &str = concat!(
    "BEGIN:VCALENDAR\r\n",
    "VERSION:2.0\r\n",
    "PRODID:-//Example//Calendar//EN\r\n",
    "X-WR-CALNAME:Team\r\n",
    "BEGIN:VEVENT\r\n",
    "UID:abc-1@example.org\r\n",
    "SUMMARY:Planung mit Übergröße und einer sehr langen Zeile die gefaltet werden\r\n",
    "  muss, damit sie passt\r\n",
    "ATTENDEE;CN=\"Doe, Jane: Sales; EU\";PARTSTAT=ACCEPTED:mailto:jane@example.org\r\n",
    "X-UNKNOWN;X-PARAM=a,b:value\r\n",
    "BEGIN:X-VENDOR-THING\r\n",
    "X-DATA:kept\r\n",
    "END:X-VENDOR-THING\r\n",
    "END:VEVENT\r\n",
    "END:VCALENDAR\r\n",
);

#[test]
fn an_unmodified_round_trip_is_byte_identical() {
    let root = parse(FOLDED.as_bytes()).unwrap();

    assert_eq!(serialize(&root), FOLDED);
}

#[test]
fn lf_only_input_round_trips_unchanged() {
    let input = FOLDED.replace("\r\n", "\n");

    let root = parse(input.as_bytes()).unwrap();

    assert_eq!(serialize(&root), input);
}

#[test]
fn folded_lines_unfold_and_quoted_params_keep_their_delimiters() {
    let root = parse(FOLDED.as_bytes()).unwrap();
    let event = root.children("VEVENT").next().unwrap();

    assert_eq!(
        event.text("SUMMARY").unwrap(),
        "Planung mit Übergröße und einer sehr langen Zeile die gefaltet werden muss, damit sie passt"
    );
    let attendee = event.property("ATTENDEE").unwrap();
    assert_eq!(attendee.param("CN"), Some("Doe, Jane: Sales; EU"));
    assert_eq!(attendee.param("partstat"), Some("ACCEPTED"));
    assert_eq!(attendee.value, "mailto:jane@example.org");
    assert_eq!(
        event.property("X-UNKNOWN").unwrap().params,
        vec![(
            "X-PARAM".to_string(),
            vec!["a".to_string(), "b".to_string()]
        )]
    );
    assert_eq!(event.children("X-VENDOR-THING").count(), 1);
}

#[test]
fn an_edit_changes_only_the_edited_line() {
    let mut root = parse(FOLDED.as_bytes()).unwrap();
    let event = root
        .components
        .iter_mut()
        .find(|c| c.name == "VEVENT")
        .unwrap();

    event.set_text("SUMMARY", "Short");

    let expected = FOLDED.replace(
        "SUMMARY:Planung mit Übergröße und einer sehr langen Zeile die gefaltet werden\r\n  muss, damit sie passt\r\n",
        "SUMMARY:Short\r\n",
    );
    assert_eq!(serialize(&root), expected);
}

#[test]
fn folding_never_splits_a_utf8_sequence() {
    let mut root = parse(FOLDED.as_bytes()).unwrap();
    let event = root
        .components
        .iter_mut()
        .find(|c| c.name == "VEVENT")
        .unwrap();
    event.set_text("DESCRIPTION", &"ü".repeat(100));

    let out = serialize(&root);

    // Unedited lines keep their original folding; check the rewritten one.
    let start = out.find("DESCRIPTION:").unwrap();
    let mut lines = out[start..].split("\r\n");
    let first = lines.next().unwrap();
    for line in std::iter::once(first).chain(lines.take_while(|line| line.starts_with(' '))) {
        assert!(line.len() <= 75, "{line}");
    }
    let reparsed = parse(out.as_bytes()).unwrap();
    let event = reparsed.children("VEVENT").next().unwrap();
    assert_eq!(event.text("DESCRIPTION").unwrap(), "ü".repeat(100));
}

#[test]
fn text_escaping_round_trips() {
    let text = "a,b;c\\d\nnext";

    assert_eq!(escape_text(text), "a\\,b\\;c\\\\d\\nnext");
    assert_eq!(unescape_text(&escape_text(text)), text);
}

#[test]
fn size_component_and_shape_limits_hold() {
    let large = format!(
        "BEGIN:VCALENDAR\r\nX:{}\r\nEND:VCALENDAR\r\n",
        "a".repeat(MAX_RESOURCE_BYTES)
    );
    assert_eq!(parse(large.as_bytes()), Err(IcalError::TooLarge));

    let many = format!(
        "BEGIN:VCALENDAR\r\n{}END:VCALENDAR\r\n",
        "BEGIN:VEVENT\r\nEND:VEVENT\r\n".repeat(MAX_COMPONENTS)
    );
    assert_eq!(parse(many.as_bytes()), Err(IcalError::TooManyComponents));

    assert_eq!(parse(&[0xff, 0xfe]), Err(IcalError::NotUtf8));
    assert_eq!(
        parse(b"BEGIN:VEVENT\r\nEND:VEVENT\r\n"),
        Err(IcalError::NotCalendar)
    );
    assert_eq!(
        parse(b"BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nEND:VCALENDAR\r\n"),
        Err(IcalError::Malformed)
    );
}
