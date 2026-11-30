-- Input keys are only live, authorized text hits from the current search
-- window. Probe each requested definition and assignment by its unique key.
WITH definition_ids AS MATERIALIZED (
    SELECT id FROM unnest($4::uuid[]) AS requested(id)
    UNION
    SELECT opt.property_definition_id
    FROM unnest($5::uuid[]) AS tags(id)
    CROSS JOIN LATERAL (
        SELECT property_definition_id FROM property_options WHERE id = tags.id OFFSET 0
    ) opt
), definitions AS MATERIALIZED (
    SELECT d.*
    FROM definition_ids wanted
    CROSS JOIN LATERAL (
        SELECT id, team_id, user_id, is_system, display_name, data_type,
               is_multi_select, specific_entity_type, created_at, updated_at
        FROM property_definitions
        WHERE id = wanted.id AND database_id IS NULL
          AND (id = ANY($4) OR data_type = 'TAG')
          AND (
              (is_system AND id = ANY($6::uuid[]))
              OR user_id = $1
              OR team_id = (SELECT team_id FROM team_user WHERE user_id = $1)
          )
        OFFSET 0
    ) d
)
SELECT e.id AS "entity_id!", e.kind AS "entity_type!: EntityType",
       d.id AS "definition_id!", matching.id AS "assignment_id?", p.value AS "value?",
       d.team_id, d.user_id, d.is_system AS "is_system!", d.display_name AS "display_name!",
       d.data_type AS "data_type!: DataType", d.is_multi_select AS "is_multi_select!",
       d.specific_entity_type AS "specific_entity_type?: EntityType",
       d.created_at AS "created_at!", d.updated_at AS "updated_at!"
FROM unnest($2::text[], $3::property_entity_type[]) AS e(id, kind)
CROSS JOIN definitions d
LEFT JOIN LATERAL (
    -- Seek through the ordered third key. Plain equality can pick the
    -- shorter entity index and filter every assignment on that entity.
    SELECT id, property_definition_id
    FROM entity_properties
    WHERE entity_id = e.id AND entity_type = e.kind AND property_definition_id >= d.id
    ORDER BY property_definition_id
    LIMIT 1
) matching ON matching.property_definition_id = d.id
LEFT JOIN LATERAL (
    SELECT "values" AS value FROM entity_properties WHERE id = matching.id
    OFFSET 0
) p ON true
WHERE e.kind = 'TASK' OR NOT d.is_system
