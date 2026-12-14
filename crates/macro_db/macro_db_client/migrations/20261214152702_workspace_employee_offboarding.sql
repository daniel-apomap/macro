SET LOCAL lock_timeout = '2s';

-- Only the operator can enumerate interrupted jobs. The settings writer gets
-- one opaque receipt from a successful removal, never a choice of subject.
CREATE TABLE workspace_employees.pending_offboard (
    receipt uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    subject uuid NOT NULL UNIQUE,
    email text NOT NULL,
    requested_by uuid NOT NULL,
    requested_at timestamptz NOT NULL DEFAULT now(),
    retry_at timestamptz NOT NULL DEFAULT now() + interval '1 minute'
);
CREATE INDEX pending_offboard_retry ON workspace_employees.pending_offboard (retry_at, receipt);
REVOKE ALL ON workspace_employees.pending_offboard FROM PUBLIC;

CREATE FUNCTION workspace_employees.offboard(
    actor_id text, actor_subject uuid, actor_email text, company uuid, address text
) RETURNS TABLE (subject uuid, receipt uuid)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
SET lock_timeout = '2s'
AS $$
DECLARE
    target_id text := 'macro|' || address;
BEGIN
    -- Lock in the same order as role changes. remove_team_member rechecks
    -- the live actor binding, owner, billing, target seat and team under lock.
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
      AND (target.team_role = 'member' OR
           (target.team_role = 'admin' AND actor.team_role = 'owner'))
    FOR SHARE OF target, actor, caller, u, m, v;
    IF NOT FOUND THEN
        RAISE SQLSTATE 'WA403' USING MESSAGE = 'Cannot manage this employee';
    END IF;

    -- A base address block also denies every plus address. Never allow a
    -- member action to disable another profile (including the team owner).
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
REVOKE ALL ON FUNCTION workspace_employees.offboard(text,uuid,text,uuid,text) FROM PUBLIC;

-- Separate autocommit calls: a failed revocation cannot roll back the block
-- or another revocation. Never expose room names or keys to the HTTP role.
CREATE FUNCTION workspace_employees.revoke_offboard(job_id uuid, step text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
SET lock_timeout = '2s'
AS $$
DECLARE
    target_id text;
BEGIN
    SELECT u.id INTO target_id FROM workspace_employees.pending_offboard job
    JOIN public."BlockedEmail" b ON b.email = job.email
    JOIN public.macro_user m ON m.id = job.subject AND m.email = job.email
    JOIN public."User" u ON u.id = 'macro|' || job.email AND u.macro_user_id = m.id AND u.email = job.email
    WHERE job.receipt = job_id AND NOT u."isAgent"
    FOR SHARE OF job, b, m, u;
    IF NOT FOUND THEN
        RAISE SQLSTATE 'WA409' USING MESSAGE = 'Offboarding binding changed';
    END IF;
    CASE step
        WHEN 'keys' THEN DELETE FROM public."UserApiKey" WHERE user_id = target_id;
        WHEN 'links' THEN UPDATE public.call_meetings SET cancelled_at = now()
            WHERE user_id = target_id AND channel_id IS NULL AND cancelled_at IS NULL;
        WHEN 'complete' THEN
            IF EXISTS (SELECT FROM public.call_participants WHERE user_id = target_id AND left_at IS NULL)
            THEN RETURN false; END IF;
            DELETE FROM workspace_employees.pending_offboard WHERE receipt = job_id;
    END CASE;
    RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION workspace_employees.revoke_offboard(uuid,text) FROM PUBLIC;

DO $$
BEGIN
    IF EXISTS (
        SELECT FROM pg_proc p, LATERAL aclexplode(p.proacl) a
        WHERE p.oid IN ('workspace_employees.offboard(text,uuid,text,uuid,text)'::regprocedure,
                        'workspace_employees.revoke_offboard(uuid,text)'::regprocedure)
          AND a.grantee <> p.proowner
    ) OR EXISTS (
        SELECT FROM pg_class c, LATERAL aclexplode(c.relacl) a
        WHERE c.oid = 'workspace_employees.pending_offboard'::regclass AND a.grantee <> c.relowner
    ) THEN RAISE EXCEPTION 'Unexpected employee offboarding ACL'; END IF;
END;
$$;
