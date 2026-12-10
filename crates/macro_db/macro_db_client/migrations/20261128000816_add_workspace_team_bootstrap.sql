SET LOCAL lock_timeout = '2s';

CREATE SCHEMA workspace_auth;
REVOKE ALL ON SCHEMA workspace_auth FROM PUBLIC;

-- The singleton is closed permanently once any team exists. A bootstrap
-- receipt, if one exists, allows the original operator's idempotent retries.
CREATE TABLE workspace_auth.team_bootstrap (
    singleton BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (singleton),
    closed BOOLEAN NOT NULL DEFAULT FALSE,
    operator_subject UUID,
    team_id UUID,
    name_digest BYTEA,
    CHECK ((team_id IS NULL) = (name_digest IS NULL)),
    CHECK (closed OR team_id IS NULL)
);
REVOKE ALL ON workspace_auth.team_bootstrap FROM PUBLIC;

CREATE FUNCTION workspace_auth.create_first_team(
    actor_subject UUID, actor_id TEXT, actor_email TEXT, proposed_id UUID, proposed_name TEXT
) RETURNS UUID
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
SET lock_timeout = '2s'
AS $$
DECLARE
    receipt workspace_auth.team_bootstrap%ROWTYPE;
    team_slug TEXT;
    proposed_name_digest BYTEA;
BEGIN
    -- Rechecks after blocking locks need new snapshots, including when the
    -- caller's statement started before a competing INSERT into team.
    IF current_setting('transaction_isolation') <> 'read committed' THEN
        RAISE SQLSTATE '25000' USING MESSAGE = 'Team bootstrap requires read committed isolation';
    END IF;

    -- The ordinary INSERT trigger locks team, then the singleton. Take the
    -- locks in the same order for a possible first write, but not for retries.
    IF EXISTS (SELECT FROM workspace_auth.team_bootstrap
               WHERE singleton AND NOT closed AND operator_subject = actor_subject) THEN
        LOCK TABLE public.team IN SHARE ROW EXCLUSIVE MODE;
    END IF;
    SELECT * INTO receipt FROM workspace_auth.team_bootstrap
    WHERE singleton AND operator_subject = actor_subject FOR UPDATE;
    IF NOT FOUND THEN
        RAISE SQLSTATE 'WA403' USING MESSAGE = 'Team bootstrap is not authorized';
    END IF;

    IF proposed_name IS NULL OR char_length(proposed_name) NOT BETWEEN 1 AND 50
       OR proposed_name <> btrim(proposed_name) OR proposed_name ~ '[[:cntrl:]]' THEN
        RAISE SQLSTATE 'WA400' USING MESSAGE = 'Invalid team name';
    END IF;

    IF NOT receipt.closed THEN
        -- Offboarding can block the address by inserting a previously absent
        -- row; a row lock on the profile alone would not serialize that insert.
        LOCK TABLE public."BlockedEmail" IN SHARE MODE;
    END IF;

    -- Same bound, verified human primary profile as the workspace session.
    -- Hold the profile and the verification row against changes through commit.
    PERFORM 1 FROM public."User" u
    JOIN public.macro_user m ON m.id = u.macro_user_id AND m.email = u.email
    JOIN public.macro_user_email_verification v
      ON v.macro_user_id = m.id AND v.email = u.email
    WHERE u.id = actor_id AND m.id = actor_subject AND u.email = actor_email
      AND u.id = 'macro|' || u.email AND v.is_verified AND NOT u."isAgent"
      AND NOT EXISTS (
          SELECT 1 FROM public."BlockedEmail" b
          WHERE b.email IN (u.email, regexp_replace(u.email, '[+][^@]*@', '@'))
      )
    FOR SHARE OF u, m, v;
    IF NOT FOUND THEN
        RAISE SQLSTATE 'WA403' USING MESSAGE = 'Team bootstrap is not authorized';
    END IF;

    proposed_name_digest := sha256(convert_to(proposed_name, 'UTF8'));
    IF receipt.team_id IS NOT NULL THEN
        IF receipt.name_digest = proposed_name_digest AND EXISTS (
            SELECT 1 FROM public.team t
            JOIN public.team_user tu ON tu.team_id = t.id AND tu.user_id = actor_id
            WHERE t.id = receipt.team_id AND t.owner_id = actor_id AND tu.team_role = 'owner'
              AND NOT t.paying AND NOT t.enterprise AND t.subscription_id IS NULL
        ) THEN
            RETURN receipt.team_id;
        END IF;
        RAISE SQLSTATE 'WA409' USING MESSAGE = 'The workspace team was already bootstrapped';
    END IF;

    IF receipt.closed OR (SELECT id FROM public.team ORDER BY id LIMIT 1) IS NOT NULL THEN
        RAISE SQLSTATE 'WA409' USING MESSAGE = 'The workspace already has or had a team';
    END IF;

    -- Match the hosted team name to slug rule. A name that cannot be turned
    -- into a slug still works and uses the existing default.
    IF proposed_name COLLATE "C" ~ '^[A-Za-z _-]+$' THEN
        team_slug := btrim(regexp_replace(upper(proposed_name COLLATE "C"), '[_ -]+', '_', 'g'), '_');
    END IF;
    IF team_slug IS NULL OR char_length(team_slug) NOT BETWEEN 1 AND 20 THEN
        team_slug := 'MACRO';
    END IF;

    INSERT INTO public.team (
        id, name, slug, owner_id, seat_count, subscription_id, paying, enterprise,
        auto_join_domain, allow_non_admin_invites, default_link_share
    ) VALUES (
        proposed_id, proposed_name, team_slug, actor_id, 1, NULL, FALSE, FALSE,
        NULL, FALSE, 'TEAM'
    );
    -- Do not modify subscription or permission rows: plan has a legacy
    -- mandatory default, but this team has no billed seat.
    INSERT INTO public.team_user (user_id, team_id, team_role)
    VALUES (actor_id, proposed_id, 'owner');

    UPDATE workspace_auth.team_bootstrap
    SET closed = TRUE, team_id = proposed_id, name_digest = proposed_name_digest
    WHERE singleton;
    RETURN proposed_id;
END;
$$;
REVOKE ALL ON FUNCTION workspace_auth.create_first_team(UUID, TEXT, TEXT, UUID, TEXT) FROM PUBLIC;

CREATE FUNCTION workspace_auth.close_team_bootstrap() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    IF EXISTS (SELECT FROM inserted_teams) THEN
        UPDATE workspace_auth.team_bootstrap SET closed = TRUE WHERE singleton AND NOT closed;
    END IF;
    RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION workspace_auth.close_team_bootstrap() FROM PUBLIC;

-- Validate the ACLs actually installed by default privileges, including column
-- grants. Run before committing the migration and again when provisioning the
-- two runtime roles. Merely revoking PUBLIC does not remove a named grant.
CREATE FUNCTION workspace_auth.assert_team_bootstrap_grants(
    reader_role REGROLE, writer_role REGROLE
) RETURNS VOID
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    bootstrap_schema OID := 'workspace_auth'::regnamespace;
    receipt_table OID := 'workspace_auth.team_bootstrap'::regclass;
    create_fn OID := 'workspace_auth.create_first_team(uuid,text,text,uuid,text)'::regprocedure;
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
                   CASE WHEN oid = create_fn THEN 'EXECUTE' ELSE '' END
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

    -- Runtime grants are not installed at migration time. Provisioning
    -- checks membership and SET ROLE paths, including NOINHERIT logins.
    IF reader_role IS NULL AND writer_role IS NULL THEN
        RETURN;
    END IF;
    IF reader_role IS NULL OR writer_role IS NULL OR reader_role = writer_role
       OR bootstrap_owner IN (reader_role, writer_role)
       OR NOT has_schema_privilege(writer_role, bootstrap_schema, 'USAGE')
       OR NOT has_function_privilege(writer_role, create_fn, 'EXECUTE')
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
REVOKE ALL ON FUNCTION workspace_auth.assert_team_bootstrap_grants(REGROLE, REGROLE) FROM PUBLIC;
SELECT workspace_auth.assert_team_bootstrap_grants(NULL, NULL);

-- Installing the trigger takes a bounded writer lock. Check for an existing
-- team under that same lock so an ordinary writer cannot race this snapshot.
CREATE TRIGGER workspace_close_team_bootstrap
AFTER INSERT ON public.team REFERENCING NEW TABLE AS inserted_teams
FOR EACH STATEMENT EXECUTE FUNCTION workspace_auth.close_team_bootstrap();

INSERT INTO workspace_auth.team_bootstrap (closed)
VALUES ((SELECT id FROM public.team ORDER BY id LIMIT 1) IS NOT NULL);
