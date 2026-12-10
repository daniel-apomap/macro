SET LOCAL lock_timeout = '2s';

-- Only workspace-auth reads and writes the private Settings catalog. DSS
-- needs one boolean, not access to the bootstrap schema or other flags.
CREATE SCHEMA workspace_crm;
REVOKE ALL ON SCHEMA workspace_crm FROM PUBLIC;

CREATE VIEW workspace_crm.merge_gate AS
SELECT enabled
FROM workspace_auth.feature_flags
WHERE key = 'enable-crm-merge';

REVOKE ALL ON workspace_crm.merge_gate FROM PUBLIC;

-- An installation may have default ACLs. Never let them make the owner-rights
-- view writable by DSS or expose it to an unrelated login.
DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM pg_catalog.pg_namespace n
        CROSS JOIN LATERAL pg_catalog.aclexplode(COALESCE(n.nspacl, pg_catalog.acldefault('n', n.nspowner))) a
        WHERE n.nspname = 'workspace_crm' AND a.grantee <> n.nspowner
    ) OR EXISTS (
        SELECT 1 FROM pg_catalog.pg_class c
        JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
        CROSS JOIN LATERAL pg_catalog.aclexplode(COALESCE(c.relacl, pg_catalog.acldefault('r', c.relowner))) a
        WHERE c.oid = 'workspace_crm.merge_gate'::regclass
          AND (c.relowner <> n.nspowner OR a.grantee <> c.relowner)
    ) THEN
        RAISE EXCEPTION 'Unexpected workspace CRM merge gate ACL; remove named and PUBLIC grants';
    END IF;
END;
$$;
