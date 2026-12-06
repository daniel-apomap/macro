SET LOCAL lock_timeout = '2s';

CREATE SCHEMA workspace_employees;
REVOKE ALL ON SCHEMA workspace_employees FROM PUBLIC;

-- A removed membership must not leave credentials for its replacement.
CREATE TABLE workspace_employees.account (
    user_id text PRIMARY KEY,
    team_id uuid NOT NULL,
    subject uuid NOT NULL REFERENCES public.macro_user(id) ON DELETE CASCADE,
    creation_id uuid UNIQUE,
    login_pending boolean NOT NULL DEFAULT false,
    provider text CHECK (provider IN ('zoho-eu', 'mailbox-org')),
    calendar_url text,
    sealed_credentials bytea,
    FOREIGN KEY (user_id,team_id) REFERENCES public.team_user(user_id,team_id) ON DELETE CASCADE,
    CHECK ((provider IS NULL) = (calendar_url IS NULL)),
    CHECK ((provider IS NULL) = (sealed_credentials IS NULL)),
    CHECK (NOT login_pending OR creation_id IS NOT NULL)
);
REVOKE ALL ON workspace_employees.account FROM PUBLIC;

-- Expose creation, not general writes to account bindings or verification.
-- In particular, never attach an existing user, alias or blocked address.
CREATE FUNCTION workspace_employees.create_profile(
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
    -- Billing is not installed. Use a unique local identifier for the mandatory legacy column.
    INSERT INTO public.macro_user(id, username, email, stripe_customer_id, has_trialed)
        VALUES (proposed, address, address, 'selfhost-' || proposed, false);
    INSERT INTO public."User"(id, macro_user_id, email) VALUES ('macro|' || address, proposed, address);
    INSERT INTO public.macro_user_email_verification(macro_user_id,email,is_verified) VALUES (proposed,address,true);
    INSERT INTO public.macro_user_info(macro_user_id,first_name,last_name) VALUES (proposed,first_name,last_name);
    INSERT INTO public."RolesOnUsers"("userId","roleId") VALUES ('macro|' || address,'self_serve');
END;
$$;
REVOKE ALL ON FUNCTION workspace_employees.create_profile(uuid,uuid,uuid,text,text,text) FROM PUBLIC;

DO $$
BEGIN
    IF EXISTS (
        SELECT FROM pg_namespace n, LATERAL aclexplode(n.nspacl) a
        WHERE n.nspname='workspace_employees' AND a.grantee<>n.nspowner
    ) OR EXISTS (
        SELECT FROM pg_class c, LATERAL aclexplode(c.relacl) a
        WHERE c.oid='workspace_employees.account'::regclass AND a.grantee<>c.relowner
    ) OR EXISTS (
        SELECT FROM pg_proc p, LATERAL aclexplode(p.proacl) a
        WHERE p.pronamespace='workspace_employees'::regnamespace AND a.grantee<>p.proowner
    ) THEN RAISE EXCEPTION 'Unexpected employee provisioning ACL'; END IF;
END;
$$;
