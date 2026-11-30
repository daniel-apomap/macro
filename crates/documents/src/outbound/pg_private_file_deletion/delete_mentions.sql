DELETE FROM comms_entity_mentions
WHERE source_entity_type = 'document' AND source_entity_id = $1
