SET LOCAL lock_timeout = '2s';

-- Workspace-wide values for the web feature flags a team owner or admin sets
-- in Settings → Features. No row means the web build's own value applies.
-- workspace-auth's feature-flags.json allowlists the keys. updated_by is the
-- admin's macro_user ID, kept for audit without a foreign key: deleting that
-- account must not remove or block the workspace's values.
CREATE TABLE workspace_auth.feature_flags (
    key TEXT PRIMARY KEY CHECK (key ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND char_length(key) <= 100),
    enabled BOOLEAN NOT NULL,
    updated_by UUID NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
REVOKE ALL ON workspace_auth.feature_flags FROM PUBLIC;

-- Only the settings writer receives grants, from grants.sql. Reject named
-- grants that default privileges installed with the table.
DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM pg_catalog.pg_class c
        JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
        CROSS JOIN LATERAL pg_catalog.aclexplode(COALESCE(c.relacl, pg_catalog.acldefault('r', c.relowner))) a
        WHERE c.oid = 'workspace_auth.feature_flags'::regclass
          AND (c.relowner <> n.nspowner OR a.grantee <> c.relowner)
    ) THEN
        RAISE EXCEPTION 'Unexpected workspace feature flag ACL; remove named and PUBLIC grants';
    END IF;
END;
$$;
