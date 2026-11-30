-- Run after fixture-users.sql, only in the disposable database.
\set ON_ERROR_STOP on
BEGIN;
DO $$
BEGIN
    IF current_database() <> 'feature_macro' THEN
        RAISE EXCEPTION 'This seed requires the disposable feature_macro database';
    END IF;
END
$$;
INSERT INTO comms_channels (id, name, channel_type, owner_id)
VALUES ('30000000-0000-4000-8000-000000000001', 'Fixture recipients', 'private', 'macro|table-owner@example.test');

INSERT INTO comms_channel_participants (channel_id, user_id, role) VALUES
    ('30000000-0000-4000-8000-000000000001', 'macro|table-owner@example.test', 'owner'),
    ('30000000-0000-4000-8000-000000000001', 'macro|table-member@example.test', 'member');
COMMIT;
