SET LOCAL lock_timeout = '2s';

-- Restricted participant writers must pass the same check without reading
-- agent rows. Replace the function in place so the existing trigger stays on.
CREATE OR REPLACE FUNCTION public.enforce_direct_agent_participant() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    direct_user TEXT;
    direct_bot UUID;
BEGIN
    -- Revoking EXECUTE does not stop a trigger installed before this change.
    -- Read privileged data only for the real participant table.
    IF TG_RELID <> 'public.comms_channel_participants'::pg_catalog.regclass THEN
        RAISE EXCEPTION 'Direct agent participant check is attached to the wrong table'
            USING ERRCODE = '42809';
    END IF;

    SELECT user_id, bot_id INTO direct_user, direct_bot
    FROM public.comms_channel_agents WHERE channel_id = NEW.channel_id AND kind = 'direct';

    IF FOUND AND NEW.user_id <> direct_user AND NEW.user_id <> 'bot|' || direct_bot::TEXT THEN
        RAISE EXCEPTION 'A direct agent conversation only permits its owner and persona'
            USING ERRCODE = '23514', CONSTRAINT = 'direct_agent_participants';
    END IF;
    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.enforce_direct_agent_participant() FROM PUBLIC;

-- CREATE OR REPLACE retains the original owner and named grants. Do not
-- elevate a function owned by another role or callable by a legacy grantee.
DO $$
BEGIN
    IF EXISTS (
        SELECT FROM pg_catalog.pg_proc f
        JOIN pg_catalog.pg_class agents
          ON agents.oid = 'public.comms_channel_agents'::pg_catalog.regclass
        WHERE f.oid = 'public.enforce_direct_agent_participant()'::pg_catalog.regprocedure
          AND (
              f.proowner <> agents.relowner
              OR EXISTS (
                  SELECT FROM pg_catalog.aclexplode(f.proacl) acl
                  WHERE acl.grantee <> f.proowner
              )
          )
    ) THEN
        RAISE EXCEPTION 'Unexpected owner or execute grant on direct agent participant check';
    END IF;
END;
$$;
