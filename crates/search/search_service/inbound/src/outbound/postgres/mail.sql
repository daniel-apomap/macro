-- Same link authority as fetch_search_inboxes_for_macro_id, in the same
-- primary snapshot as the messages. Request filters can only narrow it.
WITH authorized AS MATERIALIZED (
    (SELECT id FROM email_links WHERE macro_id = $1 LIMIT 33)
    UNION
    (SELECT link_id FROM macro_user_links WHERE primary_macro_id = $1 LIMIT 33)
), scope AS MATERIALIZED (
    SELECT count(*) > 32 AS overflow FROM authorized
), threads AS MATERIALIZED (
    SELECT t.*, l.macro_id
    FROM authorized a
    JOIN email_links l ON l.id = a.id
    CROSS JOIN LATERAL (
        SELECT t.id, t.link_id, t.created_at, t.is_signal, t.is_read,
               t.has_received_mail, t.inbox_visible,
               COALESCE(t.latest_non_spam_message_ts, t.updated_at) AS stamp
        FROM email_threads t
        WHERE t.link_id = l.id
          AND (COALESCE(t.latest_non_spam_message_ts, t.updated_at), t.id)
              < (COALESCE($3::timestamptz, 'infinity'), $4::uuid)
          AND (COALESCE(t.latest_non_spam_message_ts, t.updated_at), t.id)
              >= (COALESCE($5::timestamptz, '-infinity'), $6::uuid)
        ORDER BY COALESCE(t.latest_non_spam_message_ts, t.updated_at) DESC, t.id DESC
        LIMIT 65
    ) t
    WHERE l.deleting_at IS NULL AND l.disconnect_requested_at IS NULL
      AND (cardinality($2::uuid[]) = 0 OR l.id = ANY($2))
      AND NOT (SELECT overflow FROM scope)
    ORDER BY t.stamp DESC, t.id DESC
    LIMIT 65
), page AS MATERIALIZED (
    SELECT * FROM threads ORDER BY stamp DESC, id DESC LIMIT 64
), boundary AS (
    SELECT (SELECT overflow FROM scope) AS overflow,
           (SELECT count(*) > 64 FROM threads) AS more,
           (SELECT stamp FROM page ORDER BY stamp, id LIMIT 1) AS stamp,
           (SELECT id FROM page ORDER BY stamp, id LIMIT 1) AS id
)
SELECT b.overflow AS "overflow!", b.more AS "more!", b.stamp AS "bound_time?",
       b.id AS "bound_id?", hit.*
FROM boundary b
LEFT JOIN LATERAL (
    SELECT t.id AS "thread_id?", t.link_id AS "link_id?", t.macro_id AS "owner?",
           t.created_at AS "created_at?", t.stamp AS "stamp?", t.is_signal AS "is_signal?",
           t.is_read AS "is_read?", t.has_received_mail AS "has_received_mail?",
           t.inbox_visible AS "inbox_visible?", m.id AS "message_id?",
           m.sent_at AS "sent_at?", m.is_draft AS "is_draft?",
           left(m.subject, 2048) AS "subject?", c.email_address::text AS "sender?",
           c.name::text AS "sender_name?",
           CASE WHEN $10 THEN left(coalesce(m.body_text, m.snippet), 16384) END AS "body?"
    FROM page t
    CROSS JOIN LATERAL (
        SELECT id, subject, body_text, snippet, from_contact_id, sent_at, is_draft
        FROM email_messages
        WHERE thread_id = t.id AND link_id = t.link_id
        ORDER BY internal_date_ts DESC, id DESC
        LIMIT 32
    ) m
    CROSS JOIN LATERAL (
        SELECT is_present, in_trash, in_junk
        FROM email_message_mailbox_facts WHERE id = m.id OFFSET 0
    ) f
    LEFT JOIN LATERAL (
        SELECT email_address, name FROM email_contacts
        WHERE id = m.from_contact_id AND link_id = t.link_id OFFSET 0
    ) c ON true
    WHERE f.is_present AND NOT f.in_trash AND NOT f.in_junk
      AND (cardinality($7::uuid[]) = 0 OR t.id = ANY($7))
      AND ($8::boolean IS NULL OR t.is_signal = $8)
      AND ($9::boolean IS NULL OR t.is_read = $9)
      AND ($11::boolean IS NULL OR (NOT t.inbox_visible AND t.has_received_mail) = $11)
) hit ON true
ORDER BY hit."stamp?" DESC, hit."thread_id?" DESC,
         hit."sent_at?" DESC NULLS LAST, hit."message_id?" DESC
