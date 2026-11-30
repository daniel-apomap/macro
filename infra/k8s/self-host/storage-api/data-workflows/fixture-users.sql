-- Seed only the disposable MacroDB used by check_workflows.py.
\set ON_ERROR_STOP on
BEGIN;
DO $$
BEGIN
    IF current_database() <> 'feature_macro' THEN
        RAISE EXCEPTION 'This seed requires the disposable feature_macro database';
    END IF;
END
$$;

INSERT INTO macro_user (id, email, username, stripe_customer_id) VALUES
    ('10000000-0000-4000-8000-000000000001', 'table-owner@example.test', 'table-owner', 'fixture-owner'),
    ('10000000-0000-4000-8000-000000000002', 'table-member@example.test', 'table-member', 'fixture-member'),
    ('10000000-0000-4000-8000-000000000003', 'table-outsider@example.test', 'table-outsider', 'fixture-outsider');

INSERT INTO "User" (id, email, macro_user_id)
SELECT 'macro|' || email, email, id FROM macro_user
WHERE id IN ('10000000-0000-4000-8000-000000000001',
             '10000000-0000-4000-8000-000000000002',
             '10000000-0000-4000-8000-000000000003');

INSERT INTO macro_user_email_verification (macro_user_id, email, is_verified)
SELECT macro_user_id, email, true FROM "User"
WHERE id IN ('macro|table-owner@example.test', 'macro|table-member@example.test', 'macro|table-outsider@example.test');

INSERT INTO team (id, owner_id, name, slug) VALUES
    ('20000000-0000-4000-8000-000000000001', 'macro|table-owner@example.test', 'Fixture', 'FIXTURE'),
    ('20000000-0000-4000-8000-000000000002', 'macro|table-outsider@example.test', 'Other fixture', 'OTHER');

INSERT INTO team_user (team_id, user_id, team_role) VALUES
    ('20000000-0000-4000-8000-000000000001', 'macro|table-owner@example.test', 'owner'),
    ('20000000-0000-4000-8000-000000000001', 'macro|table-member@example.test', 'member'),
    ('20000000-0000-4000-8000-000000000002', 'macro|table-outsider@example.test', 'owner');
COMMIT;
