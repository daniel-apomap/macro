-- Apply after ../grants.sql as the MacroDB migration owner.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL search_path = pg_catalog, public;

-- Manual creation holds the team row FOR KEY SHARE. PostgreSQL requires an
-- UPDATE privilege for the lock. No admitted route changes team language.
GRANT UPDATE (language) ON team TO :"storage_role";

GRANT SELECT ON crm_companies, crm_contacts, crm_domains, crm_contact_emails TO :"storage_role";
GRANT SELECT (team_id, domain) ON crm_blocked_domains TO :"storage_role";
GRANT SELECT (retired_id, company_id) ON crm_company_aliases TO :"storage_role";
GRANT SELECT (retired_id, contact_id) ON crm_contact_aliases TO :"storage_role";

-- DSS uses the no-op metadata resolver and inserts a pending directory
-- entry. It does not need permission to run enrichment or ingest mail.
GRANT SELECT ON crm_domain_directory TO :"storage_role";
GRANT INSERT (domain) ON crm_domain_directory TO :"storage_role";

-- The DELETE is the existing create transaction's duplicate-domain cleanup.
GRANT INSERT (id, team_id, custom_name, manually_created, first_interaction, last_interaction),
      UPDATE (custom_name), DELETE ON crm_companies TO :"storage_role";
GRANT INSERT (team_id, company_id, email, name, first_interaction, last_interaction, hidden, manually_created),
      UPDATE (name) ON crm_contacts TO :"storage_role";
GRANT INSERT (company_id, team_id, domain) ON crm_domains TO :"storage_role";
-- The contact insert trigger writes its primary address here.
GRANT INSERT (contact_id, email) ON crm_contact_emails TO :"storage_role";
COMMIT;
