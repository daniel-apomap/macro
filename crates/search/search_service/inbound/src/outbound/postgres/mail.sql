-- Same link authority as fetch_search_inboxes_for_macro_id, in the same
-- primary snapshot as the messages. Request filters can only narrow it.
WITH authorized AS MATERIALIZED (
    (SELECT id FROM email_links WHERE macro_id = $1 LIMIT 33)
    UNION
    (SELECT link_id FROM macro_user_links WHERE primary_macro_id = $1 LIMIT 33)
), scope AS MATERIALIZED (
    SELECT count(*) > 32 AS overflow FROM authorized
), inboxes AS MATERIALIZED (
    SELECT l.id, l.macro_id
    FROM authorized a
    JOIN email_links l ON l.id = a.id
    WHERE l.deleting_at IS NULL AND l.disconnect_requested_at IS NULL
      AND (cardinality($2::uuid[]) = 0 OR l.id = ANY($2))
      AND NOT (SELECT overflow FROM scope)
), candidates AS MATERIALIZED (
    -- Rare terms jump directly to historical threads. Don't sort a whole
    -- mailbox for a common term: overflow uses the chronological cursor.
    SELECT l.id AS link_id, hits.thread_id
    FROM inboxes l
    CROSS JOIN LATERAL (
        SELECT m.thread_id FROM email_messages m
        WHERE m.link_id = l.id AND m.subject ILIKE $12::text
        UNION ALL
        SELECT m.thread_id FROM email_messages m
        WHERE $10 AND m.link_id = l.id AND coalesce(m.body_text, m.snippet) ILIKE $12
        UNION ALL
        SELECT m.thread_id FROM email_contacts c
        CROSS JOIN LATERAL (
            SELECT thread_id FROM email_messages
            WHERE from_contact_id = c.id AND link_id = l.id OFFSET 0
        ) m
        WHERE $10 AND c.link_id = l.id
          AND (coalesce(c.name, '') || ' ' || c.email_address) ILIKE $12
        LIMIT 257
    ) hits
    WHERE $12 IS NOT NULL
    LIMIT 257
), mode AS MATERIALIZED (
    SELECT $12 IS NOT NULL AND count(*) <= 256 AS sparse FROM candidates
), ids AS MATERIALIZED (
    SELECT DISTINCT link_id, thread_id FROM candidates WHERE (SELECT sparse FROM mode)
    UNION ALL
    SELECT l.id, t.id FROM inboxes l
    CROSS JOIN LATERAL (
        SELECT t.id
        FROM email_threads t
        WHERE t.link_id = l.id
          AND (COALESCE(t.latest_non_spam_message_ts, t.updated_at), t.id)
              < (COALESCE($3::timestamptz, 'infinity'), $4::uuid)
          AND (COALESCE(t.latest_non_spam_message_ts, t.updated_at), t.id)
              >= (COALESCE($5::timestamptz, '-infinity'), $6::uuid)
        ORDER BY COALESCE(t.latest_non_spam_message_ts, t.updated_at) DESC, t.id DESC
        LIMIT 65
    ) t
    WHERE NOT (SELECT sparse FROM mode)
), threads AS MATERIALIZED (
    SELECT t.*, l.macro_id
    FROM ids i JOIN inboxes l ON l.id = i.link_id
    CROSS JOIN LATERAL (
        SELECT t.id, t.link_id, t.created_at, t.is_signal, t.is_read,
               t.has_received_mail, t.inbox_visible, t.project_id,
               COALESCE(t.latest_non_spam_message_ts, t.updated_at) AS stamp
        FROM email_threads t
        WHERE t.id = i.thread_id AND t.link_id = l.id OFFSET 0
    ) t
    WHERE (t.stamp,t.id) < (COALESCE($3, 'infinity'), $4)
      AND (t.stamp,t.id) >= (COALESCE($5, '-infinity'), $6)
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
    SELECT DISTINCT ON (t.id) t.id AS "thread_id?", t.link_id AS "link_id?", t.macro_id AS "owner?",
           t.created_at AS "created_at?", t.stamp AS "stamp?", t.is_signal AS "is_signal?",
           t.is_read AS "is_read?", t.has_received_mail AS "has_received_mail?",
           t.inbox_visible AS "inbox_visible?", m.id AS "message_id?",
           m.sent_at AS "sent_at?", m.is_draft AS "is_draft?",
           left(m.subject, 2048) AS "subject?", c.email_address::text AS "sender?",
           c.name::text AS "sender_name?",
           CASE WHEN $10 THEN substr(content.raw, greatest(1, strpos(content.folded, ($13::text[])[1]) - 80), 320) END AS "body?"
    FROM page t
    CROSS JOIN LATERAL (
        SELECT id, subject, body_text, snippet, from_contact_id, sent_at, is_draft, internal_date_ts
        FROM email_messages
        WHERE thread_id = t.id AND link_id = t.link_id
          AND (NOT ($16::jsonb ? 'sent_after') OR sent_at >= ($16->>'sent_after')::timestamptz)
          AND (NOT ($16 ? 'sent_before') OR sent_at < ($16->>'sent_before')::timestamptz)
        OFFSET 0
    ) m
    CROSS JOIN LATERAL (
        SELECT is_present, in_trash, in_junk
        FROM email_message_mailbox_facts WHERE id = m.id OFFSET 0
    ) f
    LEFT JOIN LATERAL (
        SELECT email_address, name FROM email_contacts
        WHERE id = m.from_contact_id AND link_id = t.link_id OFFSET 0
    ) c ON true
    CROSS JOIN LATERAL (
        SELECT coalesce(c.name, '') || ' ' || coalesce(c.email_address, '') AS sender
    ) who
    CROSS JOIN LATERAL (
        SELECT coalesce(m.subject,'') || CASE WHEN $10 THEN
               E'\n' || who.sender || E'\n' || coalesce(m.body_text,m.snippet,'') ELSE '' END AS raw
        OFFSET 0
    ) full_text
    CROSS JOIN LATERAL (
        SELECT full_text.raw, CASE WHEN $15::boolean THEN full_text.raw ELSE lower(full_text.raw) END AS folded
        OFFSET 0
    ) content
    WHERE f.is_present AND NOT f.in_trash AND NOT f.in_junk
      AND lower(btrim(coalesce(m.subject,''))) <> 'workspace sign-in code'
      AND lower(btrim(coalesce(c.email_address,''))) <> ALL($17::text[])
      AND (cardinality($7::uuid[]) = 0 OR t.id = ANY($7))
      AND ($8::boolean IS NULL OR t.is_signal = $8)
      AND ($9::boolean IS NULL OR t.is_read = $9)
      AND ($11::boolean IS NULL OR (NOT t.inbox_visible AND t.has_received_mail) = $11)
      AND (NOT ($16 ? 'project_ids') OR ($16->'project_ids') ? t.project_id)
      AND (NOT ($16 ? 'has_attachment') OR ($16->>'has_attachment')::boolean = EXISTS (
          SELECT 1 FROM email_messages a WHERE a.link_id=t.link_id AND a.thread_id=t.id AND a.has_attachments))
      AND NOT EXISTS (SELECT FROM unnest($13::text[]) word WHERE strpos(content.folded,word)=0)
      AND NOT EXISTS (SELECT FROM unnest($14::text[]) word WHERE strpos(content.folded,word)>0)
      AND (NOT ($16 ? 'senders') OR EXISTS (
          SELECT FROM jsonb_array_elements_text($16->'senders') addr WHERE lower(c.email_address)=lower(addr)))
      AND NOT EXISTS (
          SELECT FROM unnest(ARRAY['recipients','cc','bcc']) part
          WHERE $16 ? part AND NOT EXISTS (
              SELECT FROM email_message_recipients r JOIN email_contacts rc ON rc.id=r.contact_id
              WHERE r.message_id=m.id AND rc.link_id=t.link_id
                AND (part='recipients' OR r.recipient_type::text=upper(part))
                AND EXISTS (SELECT FROM jsonb_array_elements_text($16->part) addr
                            WHERE lower(addr)=lower(rc.email_address))))
      AND NOT EXISTS (
          SELECT FROM jsonb_to_recordset($16->'text_matches') q(part text, text text, exclude boolean)
          WHERE coalesce(q.exclude, false) = CASE q.part
            WHEN 'any' THEN strpos(content.folded,CASE WHEN $15 THEN q.text ELSE lower(q.text) END)>0
            WHEN 'subject' THEN strpos(CASE WHEN $15 THEN coalesce(m.subject,'') ELSE lower(coalesce(m.subject,'')) END,
                                       CASE WHEN $15 THEN q.text ELSE lower(q.text) END)>0
            WHEN 'from' THEN strpos(CASE WHEN $15 THEN who.sender ELSE lower(who.sender) END,
                                    CASE WHEN $15 THEN q.text ELSE lower(q.text) END)>0
            ELSE EXISTS (
                SELECT FROM email_message_recipients r JOIN email_contacts rc ON rc.id=r.contact_id
                WHERE r.message_id=m.id AND rc.link_id=t.link_id
                  AND (q.part='to' OR r.recipient_type::text=upper(q.part))
                  AND strpos(CASE WHEN $15 THEN coalesce(r.name,rc.name,'') || ' ' || rc.email_address
                                  ELSE lower(coalesce(r.name,rc.name,'') || ' ' || rc.email_address) END,
                             CASE WHEN $15 THEN q.text ELSE lower(q.text) END)>0)
            END)
      AND CASE WHEN $16 ?| ARRAY['include_labels','exclude_labels','label_names'] THEN (
          WITH labels AS MATERIALIZED (
              SELECT lower(l.name) AS name FROM email_messages lm
              CROSS JOIN LATERAL (
                  SELECT label_id FROM email_effective_message_labels WHERE message_id=lm.id OFFSET 0
              ) el JOIN email_labels l ON l.id=el.label_id AND l.link_id=t.link_id
              WHERE lm.link_id=t.link_id AND lm.thread_id=t.id
          )
          SELECT (NOT ($16 ? 'include_labels') OR EXISTS (
                    SELECT FROM jsonb_array_elements_text($16->'include_labels') x JOIN labels ON name=lower(x)))
             AND NOT EXISTS (SELECT FROM jsonb_array_elements_text($16->'exclude_labels') x JOIN labels ON name=lower(x))
             AND NOT EXISTS (SELECT FROM jsonb_to_recordset($16->'label_names') q(name text, exclude boolean)
                             WHERE coalesce(q.exclude, false) = EXISTS (SELECT FROM labels l WHERE l.name=lower(q.name)))
      ) ELSE true END
    ORDER BY t.id, m.internal_date_ts DESC, m.id DESC
) hit ON true
ORDER BY hit."stamp?" DESC, hit."thread_id?" DESC,
         hit."sent_at?" DESC NULLS LAST, hit."message_id?" DESC
