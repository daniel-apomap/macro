-- Notification grants are for dedicated service logins in a private MacroDB.
SELECT r.rolcanlogin AND NOT (r.rolsuper OR r.rolcreaterole OR r.rolcreatedb OR
    r.rolbypassrls OR r.rolreplication OR r.rolinherit)
    AND r.oid NOT IN (
        (SELECT datdba FROM pg_database WHERE datname = current_database()),
        (SELECT relowner FROM pg_class WHERE oid = 'public.user_notification'::regclass)
    )
    AND NOT EXISTS (SELECT 1 FROM pg_auth_members WHERE member = r.oid)
    AND NOT has_schema_privilege(r.oid, 'public', 'CREATE') AS dedicated_login
FROM pg_roles r WHERE r.rolname = :'service_login'
\gset
\if :dedicated_login
\else
    \echo 'Expected a dedicated non-owner login with no role memberships.'
    SELECT 1 / 0;
\endif
