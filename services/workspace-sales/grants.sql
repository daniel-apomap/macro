-- Repeatable grants for the sales service login. Run in MacroDB as the role
-- that owns the tables, after the workspace_sales migration:
--   psql -X "$OWNER_URL" -v sales_role=<login> -f services/workspace-sales/grants.sql
\set ON_ERROR_STOP on

BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL search_path = pg_catalog, public;

GRANT CONNECT ON DATABASE :"DBNAME" TO :"sales_role";

-- Who is an active teammate and what they are called, nothing else about them.
GRANT USAGE ON SCHEMA public TO :"sales_role";
GRANT SELECT (id, email, macro_user_id, "isAgent", "deactivatedAt") ON public."User" TO :"sales_role";
GRANT SELECT (email) ON public."BlockedEmail" TO :"sales_role";
GRANT SELECT (macro_user_id, first_name, last_name) ON public.macro_user_info TO :"sales_role";
GRANT SELECT (user_id, team_id, team_role, crm_access) ON public.team_user TO :"sales_role";

-- Whose API key a request carries. Keys are stored as hashes only.
GRANT SELECT (hash, user_id) ON public."UserApiKey" TO :"sales_role";

-- The access log and catalogue revisions are only ever added to.
GRANT USAGE ON SCHEMA workspace_sales TO :"sales_role";
GRANT SELECT, INSERT, UPDATE ON workspace_sales.access TO :"sales_role";
GRANT SELECT, INSERT ON workspace_sales.access_changes TO :"sales_role";
GRANT SELECT, INSERT ON workspace_sales.catalog_revisions TO :"sales_role";

GRANT SELECT, INSERT, UPDATE ON workspace_sales.settings TO :"sales_role";
GRANT SELECT, INSERT, UPDATE ON workspace_sales.counters TO :"sales_role";
GRANT SELECT, INSERT, UPDATE, DELETE ON workspace_sales.logos TO :"sales_role";
GRANT SELECT, INSERT, UPDATE, DELETE ON workspace_sales.connections TO :"sales_role";
GRANT SELECT, INSERT, UPDATE, DELETE ON workspace_sales.personal_channels TO :"sales_role";

-- A signature and what happened to a quote are never changed.
GRANT SELECT, INSERT, UPDATE, DELETE ON workspace_sales.quotes TO :"sales_role";
GRANT SELECT, INSERT, DELETE ON workspace_sales.quote_documents TO :"sales_role";
GRANT SELECT, INSERT ON workspace_sales.quote_events TO :"sales_role";
GRANT SELECT, INSERT ON workspace_sales.signatures TO :"sales_role";
GRANT SELECT, INSERT, UPDATE, DELETE ON workspace_sales.tasks TO :"sales_role";

-- Movements, shipments and what happened to a device are only added to.
GRANT SELECT, INSERT, UPDATE ON workspace_sales.products TO :"sales_role";
GRANT SELECT, INSERT, DELETE ON workspace_sales.product_items TO :"sales_role";
GRANT SELECT, INSERT ON workspace_sales.stock_movements TO :"sales_role";
GRANT SELECT, INSERT, UPDATE ON workspace_sales.orders TO :"sales_role";
GRANT SELECT, INSERT, UPDATE, DELETE ON workspace_sales.order_lines TO :"sales_role";
GRANT SELECT, INSERT ON workspace_sales.shipments TO :"sales_role";
GRANT SELECT, INSERT, UPDATE ON workspace_sales.devices TO :"sales_role";
GRANT SELECT, INSERT ON workspace_sales.device_events TO :"sales_role";

GRANT SELECT, INSERT, UPDATE, DELETE ON workspace_sales.billing_snapshots TO :"sales_role";

COMMIT;
