SET LOCAL lock_timeout = '5s';

-- Quotes, stock and prices of a self-hosted workspace. services/workspace-sales
-- owns this schema and reaches it through its own login.
CREATE SCHEMA workspace_sales;
REVOKE ALL ON SCHEMA workspace_sales FROM PUBLIC;

-- What each teammate may use. A missing row grants nothing, whatever the
-- person's team role: admins need their own permissions too. The row goes with
-- the membership, so someone who rejoins starts without access.
CREATE TABLE workspace_sales.access (
    user_id TEXT NOT NULL,
    team_id UUID NOT NULL,
    quotes BOOLEAN NOT NULL DEFAULT FALSE,
    stock BOOLEAN NOT NULL DEFAULT FALSE,
    forecast BOOLEAN NOT NULL DEFAULT FALSE,
    discounts BOOLEAN NOT NULL DEFAULT FALSE,
    manage BOOLEAN NOT NULL DEFAULT FALSE,
    PRIMARY KEY (user_id, team_id),
    FOREIGN KEY (user_id, team_id) REFERENCES public.team_user (user_id, team_id)
        ON UPDATE CASCADE ON DELETE CASCADE
);
CREATE INDEX access_team_idx ON workspace_sales.access (team_id);

-- Who changed whose access. No foreign keys: the record outlives both people.
CREATE TABLE workspace_sales.access_changes (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    team_id UUID NOT NULL,
    user_id TEXT NOT NULL,
    permission TEXT NOT NULL
        CHECK (permission IN ('quotes', 'stock', 'forecast', 'discounts', 'manage')),
    granted BOOLEAN NOT NULL,
    changed_by TEXT NOT NULL,
    changed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX access_changes_team_idx ON workspace_sales.access_changes (team_id, id DESC);

-- Every saved catalogue. Rows are only added, so a quote can name the revision
-- it was priced from and keep its prices when the catalogue changes. The
-- service validates the document (services/workspace-sales/shared/catalog.ts).
CREATE TABLE workspace_sales.catalog_revisions (
    team_id UUID NOT NULL,
    revision INTEGER NOT NULL CHECK (revision > 0),
    catalog JSONB NOT NULL CHECK (jsonb_typeof(catalog) = 'object'),
    created_by TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (team_id, revision)
);

REVOKE ALL ON ALL TABLES IN SCHEMA workspace_sales FROM PUBLIC;

-- Grants come only from the service's grants.sql. Reject named grants that
-- default privileges installed with the schema or its tables.
DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM pg_catalog.pg_namespace n
        CROSS JOIN LATERAL pg_catalog.aclexplode(COALESCE(n.nspacl, pg_catalog.acldefault('n', n.nspowner))) a
        WHERE n.nspname = 'workspace_sales' AND a.grantee <> n.nspowner
    ) OR EXISTS (
        SELECT 1 FROM pg_catalog.pg_class c
        JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
        CROSS JOIN LATERAL pg_catalog.aclexplode(COALESCE(c.relacl, pg_catalog.acldefault('r', c.relowner))) a
        WHERE n.nspname = 'workspace_sales' AND c.relkind = 'r' AND a.grantee <> c.relowner
    ) THEN
        RAISE EXCEPTION 'Unexpected workspace sales ACL; remove named and PUBLIC grants';
    END IF;
END;
$$;
