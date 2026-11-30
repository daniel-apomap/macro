-- The caller supplies only documents admitted in this primary search window.
-- Match terms/exclusions like document_bodies.sql, but require a live source proof.
WITH viewer AS MATERIALIZED (
    -- Session-shaped credentials can also belong to agent teammate accounts.
    SELECT id FROM "User" WHERE id = $7 AND NOT "isAgent"
)
SELECT k.id::uuid AS "id!", flags.excluded AS "excluded!",
       CASE WHEN NOT flags.excluded AND hit.pos IS NOT NULL
            THEN substr(p.body, greatest(1, hit.pos - 80), 350)
       END AS "excerpt?"
FROM viewer CROSS JOIN unnest($1::text[]) AS k(id)
CROSS JOIN LATERAL (
    SELECT s.body
    FROM private_drive_search_text s
    WHERE s.document_id = k.id AND s.store_origin = $5 AND s.bucket = $6
      AND s.body IS NOT NULL
    OFFSET 0
) p
CROSS JOIN LATERAL (
    -- Validate and fold the bounded body once. A stale body cannot match or exclude.
    SELECT CASE WHEN $4::boolean THEN p.body ELSE lower(p.body) END AS body
    WHERE EXISTS (SELECT 1 FROM private_drive_search_source(k.id, false) OFFSET 0)
    OFFSET 0
) folded
CROSS JOIN LATERAL (
    SELECT EXISTS (SELECT 1 FROM unnest($3::text[]) term WHERE strpos(folded.body, term) > 0) AS excluded
    OFFSET 0
) flags
LEFT JOIN LATERAL (
    SELECT min(pos) FILTER (WHERE pos > 0) AS pos
    FROM unnest($2::text[]) term
    CROSS JOIN LATERAL (SELECT strpos(folded.body, term) AS pos) found
    WHERE NOT flags.excluded
    HAVING bool_and(pos > 0)
) hit ON true
