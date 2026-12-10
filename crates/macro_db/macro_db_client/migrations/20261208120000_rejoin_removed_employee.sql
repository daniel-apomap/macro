SET LOCAL lock_timeout = '2s';

-- Team removal keeps the profile, its documents and its login. Adding the
-- same address again rejoins that profile instead of failing on its address.
-- Only profiles employee provisioning created qualify, only while they belong
-- to no team, and create_profile still refuses blocked (offboarded) addresses.
CREATE FUNCTION workspace_employees.removed_profile(address text) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
    SELECT m.id FROM public."User" u
    JOIN public.macro_user m ON m.id = u.macro_user_id AND m.email = u.email
    WHERE u.id = 'macro|' || address AND u.email = address AND NOT u."isAgent"
      AND m.stripe_customer_id = 'selfhost-' || m.id::text
      AND NOT EXISTS (SELECT 1 FROM public.team_user t WHERE t.user_id = u.id)
$$;
REVOKE ALL ON FUNCTION workspace_employees.removed_profile(text) FROM PUBLIC;

-- Same signature, so the settings writer keeps its EXECUTE grant.
CREATE OR REPLACE FUNCTION workspace_employees.create_profile(
    actor uuid, company uuid, proposed uuid, address text, first_name text, last_name text
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
    PERFORM 1 FROM public.team t JOIN public.team_user a ON a.team_id = t.id
    JOIN public."User" u ON u.id = a.user_id
    JOIN public.macro_user m ON m.id = u.macro_user_id AND m.email = u.email
    JOIN public.macro_user_email_verification v ON v.macro_user_id = m.id AND v.email = m.email
    WHERE t.id = company AND NOT t.paying AND NOT t.enterprise AND t.subscription_id IS NULL
      AND m.id = actor AND u.id = 'macro|' || m.email AND v.is_verified AND NOT u."isAgent"
      AND a.team_role IN ('admin','owner') AND (a.team_role = 'owner') = (t.owner_id = u.id)
      AND NOT EXISTS (SELECT 1 FROM public."BlockedEmail" WHERE email IN
          (m.email, regexp_replace(m.email, '[+][^@]*@', '@')))
    FOR SHARE OF t,a,u,m,v;
    IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE = 'WA403', MESSAGE = 'Employee creation is not authorized'; END IF;
    IF address <> lower(btrim(address)) OR length(address) > 254 OR address !~ '^[^@[:space:][:cntrl:]]+@[^@[:space:][:cntrl:]]+$'
       OR EXISTS (SELECT 1 FROM public."BlockedEmail" WHERE email IN (address, regexp_replace(address, '[+][^@]*@', '@')))
    THEN RAISE EXCEPTION USING ERRCODE = 'WA409', MESSAGE = 'Address unavailable'; END IF;
    -- Rejoin a removed employee's profile. The caller's team membership
    -- insert refuses a profile that joined a team in the meantime.
    PERFORM 1 FROM public.macro_user WHERE id = proposed FOR UPDATE;
    IF FOUND THEN
        IF proposed IS DISTINCT FROM workspace_employees.removed_profile(address) THEN
            RAISE EXCEPTION USING ERRCODE = 'WA409', MESSAGE = 'Address unavailable';
        END IF;
        UPDATE public.macro_user_email_verification SET is_verified = true
            WHERE macro_user_id = proposed AND email = address;
        IF NOT FOUND THEN
            INSERT INTO public.macro_user_email_verification(macro_user_id,email,is_verified) VALUES (proposed,address,true);
        END IF;
        UPDATE public.macro_user_info SET first_name = create_profile.first_name, last_name = create_profile.last_name
            WHERE macro_user_id = proposed;
        IF NOT FOUND THEN
            INSERT INTO public.macro_user_info(macro_user_id,first_name,last_name) VALUES (proposed,first_name,last_name);
        END IF;
        INSERT INTO public."RolesOnUsers"("userId","roleId") VALUES ('macro|' || address,'self_serve') ON CONFLICT DO NOTHING;
        RETURN;
    END IF;
    -- Billing is not installed. Use a unique local identifier for the mandatory legacy column.
    INSERT INTO public.macro_user(id, username, email, stripe_customer_id, has_trialed)
        VALUES (proposed, address, address, 'selfhost-' || proposed, false);
    INSERT INTO public."User"(id, macro_user_id, email) VALUES ('macro|' || address, proposed, address);
    INSERT INTO public.macro_user_email_verification(macro_user_id,email,is_verified) VALUES (proposed,address,true);
    INSERT INTO public.macro_user_info(macro_user_id,first_name,last_name) VALUES (proposed,first_name,last_name);
    INSERT INTO public."RolesOnUsers"("userId","roleId") VALUES ('macro|' || address,'self_serve');
END;
$$;

DO $$
BEGIN
    IF EXISTS (
        SELECT FROM pg_proc p, LATERAL aclexplode(p.proacl) a
        WHERE p.oid = 'workspace_employees.removed_profile(text)'::regprocedure AND a.grantee <> p.proowner
    ) THEN RAISE EXCEPTION 'Unexpected employee provisioning ACL'; END IF;
END;
$$;
