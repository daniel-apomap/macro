-- Text work runs only on eligible ids from the live window in this snapshot.
SELECT k.id::uuid AS "id!", flags.excluded AS "excluded!",
       CASE WHEN NOT flags.excluded AND hit.pos IS NOT NULL
            THEN substr(p.body, greatest(1, hit.pos - 80), 350)
       END AS "excerpt?"
FROM unnest($1::text[]) AS k(id)
CROSS JOIN LATERAL (
    SELECT left(s.body, $5) AS body
    FROM workspace_sync.search_documents s
    JOIN workspace_sync.rooms r ON r.document_id = s.document_id AND r.head = s.indexed
    WHERE s.document_id = k.id AND s.indexed = s.wanted
    OFFSET 0
) p
CROSS JOIN LATERAL (SELECT CASE WHEN $4::boolean THEN p.body ELSE lower(p.body) END AS body) folded
CROSS JOIN LATERAL (
    SELECT EXISTS (SELECT 1 FROM unnest($3::text[]) term WHERE strpos(folded.body, term) > 0) AS excluded
) flags
LEFT JOIN LATERAL (
    SELECT min(pos) FILTER (WHERE pos > 0) AS pos
    FROM unnest($2::text[]) term
    CROSS JOIN LATERAL (SELECT strpos(folded.body, term) AS pos) found
    HAVING bool_and(pos > 0)
) hit ON true
