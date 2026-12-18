SET LOCAL lock_timeout = '2s';

-- A self-hosted team still needs exactly one technical owner. Before an
-- admin demotes or removes that person, move the binding to the acting
-- admin in the same transaction. Never grant the web login owner_id writes.
CREATE FUNCTION workspace_employees.take_ownership(
    actor_id text, actor_subject uuid, actor_email text, company uuid, previous_id text
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
SET lock_timeout = '2s'
AS $$
BEGIN
    PERFORM 1 FROM public.team
    WHERE id = company AND owner_id = previous_id AND owner_id <> actor_id
      AND NOT enterprise AND NOT paying AND subscription_id IS NULL
    FOR UPDATE;
    IF NOT FOUND THEN
        RAISE SQLSTATE 'WA409' USING MESSAGE = 'Team ownership changed';
    END IF;

    PERFORM 1 FROM public.team_user a
    JOIN public."User" u ON u.id = a.user_id
    JOIN public.macro_user m ON m.id = u.macro_user_id AND m.email = u.email
    JOIN public.macro_user_email_verification v ON v.email = m.email AND v.macro_user_id = m.id
    WHERE a.team_id = company AND a.user_id = actor_id AND a.team_role = 'admin'
      AND m.id = actor_subject AND m.email = actor_email AND u.id = 'macro|' || actor_email
      AND v.is_verified AND NOT u."isAgent" AND u."deactivatedAt" IS NULL
      AND NOT EXISTS (SELECT FROM public."BlockedEmail"
                      WHERE email IN (actor_email, regexp_replace(actor_email, '[+][^@]*@', '@')))
      AND NOT EXISTS (SELECT FROM public.team WHERE owner_id = actor_id)
    FOR UPDATE OF a FOR SHARE OF u, m, v;
    IF NOT FOUND THEN
        RAISE SQLSTATE 'WA403' USING MESSAGE = 'Team administrator required';
    END IF;

    UPDATE public.team_user SET team_role = 'admin'
    WHERE team_id = company AND user_id = previous_id AND team_role = 'owner';
    IF NOT FOUND THEN
        RAISE SQLSTATE 'WA409' USING MESSAGE = 'Inconsistent team ownership';
    END IF;
    UPDATE public.team_user SET team_role = 'owner'
    WHERE team_id = company AND user_id = actor_id;
    UPDATE public.team SET owner_id = actor_id WHERE id = company;
END;
$$;
REVOKE ALL ON FUNCTION workspace_employees.take_ownership(text,uuid,text,uuid,text) FROM PUBLIC;

DO $$
BEGIN
    IF EXISTS (
        SELECT FROM pg_proc p, LATERAL aclexplode(p.proacl) a
        WHERE p.oid = 'workspace_employees.take_ownership(text,uuid,text,uuid,text)'::regprocedure
          AND a.grantee <> p.proowner
    ) THEN
        RAISE EXCEPTION 'Unexpected workspace ownership function ACL';
    END IF;
END;
$$;

-- Keep the existing removal and cleanup checks. An admin can offboard a
-- peer as well as a member. remove_team_member rechecks the caller, refuses
-- self-removal and protects the technical owner until the handoff above.
CREATE OR REPLACE FUNCTION workspace_employees.offboard(
    actor_id text, actor_subject uuid, actor_email text, company uuid, address text
) RETURNS TABLE (subject uuid, receipt uuid)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
SET lock_timeout = '2s'
AS $$
DECLARE
    target_id text := 'macro|' || address;
BEGIN
    PERFORM 1 FROM public.team WHERE id = company FOR UPDATE;
    SELECT m.id INTO subject
    FROM public.team_user target
    JOIN public.team_user actor ON actor.team_id = target.team_id AND actor.user_id = actor_id
    JOIN public."User" caller ON caller.id = actor.user_id
    JOIN public."User" u ON u.id = target.user_id
    JOIN public.macro_user m ON m.id = u.macro_user_id AND m.email = u.email
    JOIN public.macro_user_email_verification v ON v.email = m.email AND v.macro_user_id = m.id
    WHERE target.user_id = target_id AND target.team_id = company
      AND caller."deactivatedAt" IS NULL AND u."deactivatedAt" IS NULL
      AND u.email = address AND v.is_verified AND NOT u."isAgent"
      AND actor.team_role IN ('admin', 'owner') AND target.team_role IN ('member', 'admin')
    FOR SHARE OF target, actor, caller, u, m, v;
    IF NOT FOUND THEN
        RAISE SQLSTATE 'WA403' USING MESSAGE = 'Cannot manage this employee';
    END IF;

    IF EXISTS (
        SELECT FROM public.macro_user m
        WHERE m.email LIKE '%+%' AND regexp_replace(m.email, '[+][^@]*@', '@') = address
    ) THEN
        RAISE SQLSTATE 'WA409' USING MESSAGE = 'Address requires operator review';
    END IF;

    PERFORM workspace_auth.remove_team_member(actor_id, actor_subject, actor_email, company, target_id);
    INSERT INTO public."BlockedEmail" (email) VALUES (address) ON CONFLICT DO NOTHING;
    INSERT INTO workspace_employees.pending_offboard AS job (subject, email, requested_by)
    VALUES (subject, address, actor_subject) RETURNING job.receipt INTO receipt;
    RETURN NEXT;
END;
$$;
