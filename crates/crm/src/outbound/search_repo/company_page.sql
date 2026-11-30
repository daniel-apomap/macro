-- Start from the indexed team/visibility timeline. Named IDs already bound
-- the read and can use the primary key instead of scanning for the IDs.
WITH allowed AS MATERIALIZED (
    -- Same current membership rule as member_access; the live role also
    -- guards archived rows if the caller's receipt predates a downgrade.
    SELECT 1 FROM team_user
    WHERE team_id = $1 AND user_id = $12
      AND (crm_access OR team_role <> 'member')
      AND (NOT $2 OR team_role <> 'member')
), scanned AS MATERIALIZED (
    (
        SELECT c.id, c.custom_name, c.email_sync, c.first_interaction, c.last_interaction
        FROM crm_companies c
        WHERE EXISTS (SELECT 1 FROM allowed)
          AND cardinality($3::uuid[]) = 0 AND c.team_id = $1 AND c.hidden = $2
          AND (c.last_interaction, c.id) < (
              COALESCE($4::timestamptz, 'infinity'),
              COALESCE($5::uuid, 'ffffffff-ffff-ffff-ffff-ffffffffffff')
          )
        ORDER BY c.last_interaction DESC NULLS LAST, c.id DESC
        LIMIT ($6::bigint + 1)
    )
    UNION ALL
    SELECT c.id, c.custom_name, c.email_sync, c.first_interaction, c.last_interaction
    FROM allowed CROSS JOIN unnest($3) AS wanted(id)
    CROSS JOIN LATERAL (
        SELECT c.id, c.custom_name, c.email_sync, c.first_interaction, c.last_interaction
        FROM crm_companies c
        WHERE c.id = wanted.id AND c.team_id = $1 AND c.hidden = $2
          AND (c.last_interaction, c.id) < (
              COALESCE($4::timestamptz, 'infinity'),
              COALESCE($5::uuid, 'ffffffff-ffff-ffff-ffff-ffffffffffff')
          )
        OFFSET 0
    ) c
), company_window AS MATERIALIZED (
    SELECT * FROM scanned ORDER BY last_interaction DESC, id DESC LIMIT $6
), domain_rows AS MATERIALIZED (
    -- A company can collect multiple domains. Count a sentinel before
    -- matching and hydrating; no company can turn the request into a scan.
    SELECT c.id AS company_id, d.id AS domain_id, d.domain, d.created_at,
           d.team_id, directory.name, directory.description
    FROM company_window c
    CROSS JOIN LATERAL (
        SELECT id, team_id, domain, created_at
        FROM crm_domains WHERE company_id = c.id
        LIMIT $7
    ) d
    LEFT JOIN LATERAL (
        SELECT name, description FROM crm_domain_directory
        WHERE d.team_id = $1 AND lower(domain) = lower(d.domain)
        OFFSET 0
    ) directory ON true
), domain_matches AS MATERIALIZED (
    SELECT company_id, count(*) = $7 AS exhausted,
           bool_or(team_id = $1 AND (domain ILIKE $8 OR name ILIKE $8)) AS matched,
           bool_or(team_id = $1 AND (domain ILIKE ANY($9::text[]) OR name ILIKE ANY($9))) AS excluded
    FROM domain_rows GROUP BY company_id
), matched AS MATERIALIZED (
    SELECT c.*
    FROM company_window c LEFT JOIN domain_matches d ON d.company_id = c.id
    WHERE (c.custom_name ILIKE $8 OR d.matched)
      AND NOT COALESCE(c.custom_name ILIKE ANY($9::text[]), false)
      AND NOT COALESCE(d.excluded, false)
    ORDER BY c.last_interaction DESC, c.id DESC
    LIMIT $11
)
SELECT
    (SELECT count(*) FROM scanned) > $6 AS "more_companies!",
    EXISTS (SELECT 1 FROM domain_matches WHERE exhausted) AS "domain_budget_exhausted!",
    last.id AS "last_scanned_id?", last.last_interaction AS "last_scanned_at?",
    c.id AS "company_id?", c.email_sync AS "company_email_sync?",
    c.first_interaction AS "company_created_at?", c.last_interaction AS "company_updated_at?",
    d.domain_id AS "domain_id?", d.domain AS "domain?", d.created_at AS "domain_created_at?",
    coalesce(c.custom_name, d.name) AS "display_name?", d.description AS "description?",
    regexp_replace(coalesce(c.custom_name, d.name, d.domain, ''), $10, '<macro_em>\1</macro_em>', 'gi') AS "name_highlighted?"
FROM (SELECT 1) AS anchor
LEFT JOIN LATERAL (
    SELECT id, last_interaction FROM company_window ORDER BY last_interaction, id LIMIT 1
) last ON true
LEFT JOIN matched c ON true
LEFT JOIN domain_rows d ON d.company_id = c.id AND d.team_id = $1
ORDER BY c.last_interaction DESC, c.id DESC, d.created_at ASC NULLS LAST, d.domain_id
