-- Channel WebSocket tracking only. Run as the private MacroDB owner with
-- psql -X -v gateway_role=<dedicated non-owner gateway login> -f gateway-grants.sql
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL search_path = pg_catalog, public;

GRANT CONNECT ON DATABASE :"DBNAME" TO :"gateway_role";
GRANT USAGE ON SCHEMA public TO :"gateway_role";
-- Admit tracking using the channel membership query, then resolve the live
-- roster before publishing presence. The gateway need not read message bodies.
GRANT SELECT (id) ON comms_channels TO :"gateway_role";
GRANT SELECT (channel_id, user_id, left_at) ON comms_channel_participants TO :"gateway_role";
GRANT SELECT (entity_id, stream_key) ON active_streams TO :"gateway_role";

-- Record open/ping/close events and, as upstream does in this service,
-- aggregate them into the recently-used scores.
GRANT SELECT, INSERT, UPDATE ON frecency_events, frecency_aggregates TO :"gateway_role";
GRANT USAGE ON SEQUENCE frecency_events_id_seq, frecency_aggregates_id_seq TO :"gateway_role";
GRANT SELECT (id) ON "User" TO :"gateway_role";
GRANT SELECT (user_id, seen_at), INSERT (user_id, seen_at), UPDATE (seen_at)
    ON user_last_seen TO :"gateway_role";
COMMIT;
