SET LOCAL lock_timeout = '2s';

-- The AI models a self-hosted workspace offers its members, chosen by a team
-- owner or admin in Settings → AI models. One row for the whole workspace; no
-- row means no model has been chosen and the agent refuses to run. The ids
-- are `provider/model` routing ids; workspace-auth's ai-models.json is the
-- catalog they come from, and readers ignore ids it no longer lists.
-- updated_by is the admin's macro_user ID, kept for audit without a foreign
-- key: deleting that account must not remove the workspace's choice.
--
-- A schema of its own, not workspace_auth or public: the agent service reads
-- this table, the workspace_auth schema may be used only by the settings
-- writer, and every login with access to public application tables would
-- otherwise get write access through default privileges.
CREATE SCHEMA workspace_ai;
REVOKE ALL ON SCHEMA workspace_ai FROM PUBLIC;

CREATE TABLE workspace_ai.model_policy (
    singleton BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (singleton),
    -- Each id has the routing shape; ids never contain a comma.
    allowed_models TEXT[] NOT NULL CHECK (
        cardinality(allowed_models) BETWEEN 1 AND 50
        AND array_position(allowed_models, NULL) IS NULL
        AND array_to_string(allowed_models, ',')
            ~ '^[a-z0-9-]+/[A-Za-z0-9._:-]{1,190}(,[a-z0-9-]+/[A-Za-z0-9._:-]{1,190})*$'
    ),
    default_model TEXT NOT NULL CHECK (
        default_model ~ '^[a-z0-9-]+/[A-Za-z0-9._:-]+$' AND char_length(default_model) <= 200
    ),
    updated_by UUID NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (default_model = ANY (allowed_models))
);
REVOKE ALL ON workspace_ai.model_policy FROM PUBLIC;

-- Grants come only from workspace-auth's grants.sql (the settings writer) and
-- the agent service's grants.sql (a reader). Reject named grants that default
-- privileges installed with the schema or the table.
DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM pg_catalog.pg_namespace n
        CROSS JOIN LATERAL pg_catalog.aclexplode(COALESCE(n.nspacl, pg_catalog.acldefault('n', n.nspowner))) a
        WHERE n.nspname = 'workspace_ai' AND a.grantee <> n.nspowner
    ) OR EXISTS (
        SELECT 1 FROM pg_catalog.pg_class c
        JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
        CROSS JOIN LATERAL pg_catalog.aclexplode(COALESCE(c.relacl, pg_catalog.acldefault('r', c.relowner))) a
        WHERE c.oid = 'workspace_ai.model_policy'::regclass
          AND (c.relowner <> n.nspowner OR a.grantee <> c.relowner)
    ) THEN
        RAISE EXCEPTION 'Unexpected workspace AI model policy ACL; remove named and PUBLIC grants';
    END IF;
END;
$$;
