SET LOCAL lock_timeout = '2s';

-- Keep DELETE on team_user out of the runtime writer's grants. The only
-- removal it can initiate verifies the nominated team, actor, and target
-- and commits the membership, seat and channel changes together.
CREATE FUNCTION workspace_auth.remove_team_member(
    actor_id TEXT, actor_subject UUID, actor_email TEXT, expected_team_id UUID, target_id TEXT
) RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
SET lock_timeout = '2s'
AS $$
DECLARE
    actor_team UUID;
    locked_team RECORD;
    target_email TEXT;
BEGIN
    IF current_setting('transaction_isolation') <> 'read committed' THEN
        RAISE SQLSTATE '25000' USING MESSAGE = 'Team removal requires read committed isolation';
    END IF;

    SELECT team_id INTO actor_team FROM public.team_user
    WHERE user_id = actor_id AND team_role IN ('admin', 'owner');
    IF NOT FOUND THEN
        RAISE SQLSTATE 'WA403' USING MESSAGE = 'Team administrator required';
    END IF;
    IF actor_team IS DISTINCT FROM expected_team_id THEN
        RAISE SQLSTATE 'WA409' USING MESSAGE = 'The requested team is not the current team';
    END IF;

    -- Take the same team row lock as invitation acceptance and settings
    -- changes. Recheck authority after any wait, not against the first read.
    SELECT owner_id, enterprise, paying, subscription_id, seat_count
    INTO locked_team FROM public.team WHERE id = expected_team_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE SQLSTATE 'WA409' USING MESSAGE = 'The requested team is not the current team';
    END IF;

    PERFORM 1 FROM public.team_user actor
    JOIN public."User" u ON u.id = actor.user_id
    JOIN public.macro_user m ON m.id = u.macro_user_id AND m.email = u.email
    JOIN public.macro_user_email_verification v
      ON v.email = u.email AND v.macro_user_id = m.id
    WHERE actor.user_id = actor_id AND actor.team_id = expected_team_id
      AND actor.team_role IN ('admin', 'owner')
      AND (actor.team_role = 'owner') = (actor_id = locked_team.owner_id)
      AND u.id = 'macro|' || actor_email AND m.id = actor_subject AND u.email = actor_email
      AND v.is_verified AND NOT u."isAgent"
      AND NOT EXISTS (
          SELECT 1 FROM public."BlockedEmail" b
          WHERE b.email IN (actor_email, regexp_replace(actor_email, '[+][^@]*@', '@'))
      )
      AND NOT EXISTS (
          SELECT 1 FROM public.team WHERE owner_id = actor_id AND id <> expected_team_id
      )
    FOR SHARE OF actor, u, m, v;
    IF NOT FOUND THEN
        RAISE SQLSTATE 'WA403' USING MESSAGE = 'Team administrator required';
    END IF;

    IF locked_team.enterprise OR locked_team.paying OR locked_team.subscription_id IS NOT NULL THEN
        RAISE SQLSTATE 'WA422' USING MESSAGE = 'Team removal requires an unbilled team';
    END IF;
    IF target_id IN (actor_id, locked_team.owner_id) THEN
        RAISE SQLSTATE 'WA403' USING MESSAGE = 'Cannot remove yourself or the team owner';
    END IF;

    -- The target need not still be verified or enrolled. Removing a blocked
    -- profile must work, while agent and included seats stay out of scope.
    SELECT email INTO target_email FROM public."User"
    WHERE id = target_id AND NOT "isAgent" FOR SHARE;
    IF NOT FOUND THEN
        RAISE SQLSTATE 'WA404' USING MESSAGE = 'Team member not found';
    END IF;
    DELETE FROM public.team_user member
    WHERE member.user_id = target_id AND member.team_id = expected_team_id
      AND member.team_role IN ('member', 'admin') AND NOT member.seat_included
      AND NOT EXISTS (SELECT 1 FROM public.team WHERE owner_id = target_id);
    IF NOT FOUND THEN
        RAISE SQLSTATE 'WA404' USING MESSAGE = 'Team member not found';
    END IF;
    IF locked_team.seat_count <= 1 THEN
        RAISE SQLSTATE 'WA409' USING MESSAGE = 'Inconsistent team seat count';
    END IF;

    UPDATE public.team SET seat_count = seat_count - 1 WHERE id = expected_team_id;

    -- An imported pending invitation must not re-admit the removed member.
    DELETE FROM public.team_invite WHERE email = target_email AND team_id = expected_team_id;

    -- Revoke both auto-joined and manually joined team channels. Keep
    -- membership history, direct messages and channels outside this team.
    UPDATE public.comms_channel_participants participant
    SET left_at = now()
    FROM public.comms_channels channel
    WHERE participant.user_id = target_id AND participant.left_at IS NULL
      AND participant.channel_id = channel.id AND channel.team_id = expected_team_id;
END;
$$;
REVOKE ALL ON FUNCTION workspace_auth.remove_team_member(TEXT, UUID, TEXT, UUID, TEXT) FROM PUBLIC;

-- Check this new function without invalidating existing, provisioned
-- bootstrap grants. ALTER DEFAULT PRIVILEGES can grant to named roles.
DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM pg_catalog.pg_proc p
        JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
        CROSS JOIN LATERAL pg_catalog.aclexplode(COALESCE(p.proacl, pg_catalog.acldefault('f', p.proowner))) a
        WHERE p.oid = 'workspace_auth.remove_team_member(text,uuid,text,uuid,text)'::regprocedure
          AND (p.proowner <> n.nspowner OR a.grantee <> p.proowner)
    ) THEN
        RAISE EXCEPTION 'Unexpected workspace team removal ACL; remove named and PUBLIC grants';
    END IF;
END;
$$;

-- Extend the bootstrap ACL allowlist for this second guarded operation.
-- An older grants.sql can still provision bootstrap without team removal.
CREATE OR REPLACE FUNCTION workspace_auth.assert_team_bootstrap_grants(
    reader_role REGROLE, writer_role REGROLE
) RETURNS VOID
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    bootstrap_schema OID := 'workspace_auth'::regnamespace;
    receipt_table OID := 'workspace_auth.team_bootstrap'::regclass;
    create_fn OID := 'workspace_auth.create_first_team(uuid,text,text,uuid,text)'::regprocedure;
    remove_fn OID := 'workspace_auth.remove_team_member(text,uuid,text,uuid,text)'::regprocedure;
    bootstrap_owner OID;
BEGIN
    SELECT nspowner INTO STRICT bootstrap_owner FROM pg_namespace WHERE oid = bootstrap_schema;
    IF bootstrap_owner <> quote_ident(current_user)::regrole THEN
        RAISE EXCEPTION 'Run bootstrap provisioning as the workspace_auth schema owner';
    END IF;

    IF EXISTS (
        WITH objects(owner_id, acl, writer_privilege) AS (
            SELECT nspowner, COALESCE(nspacl, acldefault('n', nspowner)), 'USAGE'::TEXT
            FROM pg_namespace WHERE oid = bootstrap_schema
            UNION ALL
            SELECT relowner, COALESCE(relacl, acldefault('r', relowner)), ''
            FROM pg_class WHERE oid = receipt_table
            UNION ALL
            SELECT bootstrap_owner, attacl, ''
            FROM pg_attribute WHERE attrelid = receipt_table AND attacl IS NOT NULL
            UNION ALL
            SELECT proowner, COALESCE(proacl, acldefault('f', proowner)),
                   CASE WHEN oid IN (create_fn, remove_fn) THEN 'EXECUTE' ELSE '' END
            FROM pg_proc WHERE pronamespace = bootstrap_schema
        )
        SELECT FROM objects o
        LEFT JOIN LATERAL aclexplode(o.acl) a ON TRUE
        WHERE o.owner_id <> bootstrap_owner
           OR (a.grantee <> bootstrap_owner
               AND NOT (COALESCE(a.grantee = writer_role, FALSE)
                        AND a.privilege_type = o.writer_privilege AND NOT a.is_grantable))
    ) THEN
        RAISE EXCEPTION 'Unexpected workspace team bootstrap ACL; remove named and PUBLIC grants';
    END IF;

    IF reader_role IS NULL AND writer_role IS NULL THEN
        RETURN;
    END IF;
    IF reader_role IS NULL OR writer_role IS NULL OR reader_role = writer_role
       OR bootstrap_owner IN (reader_role, writer_role)
       OR NOT has_schema_privilege(writer_role, bootstrap_schema, 'USAGE')
       OR NOT has_function_privilege(writer_role, create_fn, 'EXECUTE')
       OR has_table_privilege(reader_role, 'public.team_user', 'DELETE, TRUNCATE')
       OR has_table_privilege(writer_role, 'public.team_user', 'DELETE, TRUNCATE')
       OR EXISTS (SELECT FROM pg_roles WHERE oid IN (reader_role, writer_role)
                  AND (rolsuper OR rolcreaterole)) THEN
        RAISE EXCEPTION 'Workspace auth requires distinct, unprivileged bootstrap runtime roles';
    END IF;
    IF EXISTS (
        SELECT FROM pg_roles r
        WHERE (r.oid IN (reader_role, writer_role)
               OR (r.rolcanlogin AND has_database_privilege(r.oid, current_database(), 'CONNECT')))
          AND NOT r.rolsuper AND r.oid <> bootstrap_owner
          AND (pg_has_role(r.oid, bootstrap_owner, 'MEMBER')
               OR (r.oid <> writer_role AND pg_has_role(r.oid, writer_role, 'MEMBER'))
               OR pg_has_role(r.oid, 'pg_read_all_data', 'MEMBER')
               OR pg_has_role(r.oid, 'pg_write_all_data', 'MEMBER'))
    ) THEN
        RAISE EXCEPTION 'Unexpected role membership can access workspace team bootstrap';
    END IF;
END;
$$;
