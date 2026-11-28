CREATE SCHEMA workspace_auth;
REVOKE ALL ON SCHEMA workspace_auth FROM PUBLIC;

-- The owner designates one enrolled subject. The receipt deliberately outlives
-- the team, so deletion does not reopen bootstrap. NULL subject disables it.
CREATE TABLE workspace_auth.team_bootstrap (
    singleton BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (singleton),
    operator_subject UUID,
    team_id UUID,
    name_digest BYTEA,
    CHECK ((team_id IS NULL) = (name_digest IS NULL))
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

    SELECT * INTO receipt FROM workspace_auth.team_bootstrap
    WHERE singleton AND operator_subject = actor_subject FOR UPDATE;
    IF NOT FOUND THEN
        RAISE SQLSTATE 'WA403' USING MESSAGE = 'Team bootstrap is not authorized';
    END IF;

    IF proposed_name IS NULL OR char_length(proposed_name) NOT BETWEEN 1 AND 50
       OR proposed_name <> btrim(proposed_name) OR proposed_name ~ '[[:cntrl:]]' THEN
        RAISE SQLSTATE 'WA400' USING MESSAGE = 'Invalid team name';
    END IF;

    IF receipt.team_id IS NULL THEN
        -- A normal team insert need not know about the receipt. Exclude all
        -- team writers while checking emptiness and inserting the first row.
        LOCK TABLE public.team IN SHARE ROW EXCLUSIVE MODE;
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

    IF (SELECT id FROM public.team ORDER BY id LIMIT 1) IS NOT NULL THEN
        RAISE SQLSTATE 'WA409' USING MESSAGE = 'The workspace already has a team';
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
    SET team_id = proposed_id, name_digest = proposed_name_digest
    WHERE singleton;
    RETURN proposed_id;
END;
$$;
REVOKE ALL ON FUNCTION workspace_auth.create_first_team(UUID, TEXT, TEXT, UUID, TEXT) FROM PUBLIC;
