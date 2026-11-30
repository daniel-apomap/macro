-- Run as the disposable PostgreSQL administrator after the MacroDB user seed.
-- The feature_auth database must already exist and must be empty.
\set ON_ERROR_STOP on
\connect feature_auth
BEGIN;
REVOKE CONNECT ON DATABASE feature_auth FROM PUBLIC;
CREATE ROLE feature_auth_login LOGIN NOINHERIT;
CREATE ROLE feature_profile LOGIN NOINHERIT;
GRANT CONNECT ON DATABASE feature_auth TO feature_auth_login;

-- The verifier reads these Better Auth columns. This fixture does not test
-- OTP delivery or create a substitute login API.
CREATE TABLE "user" (id text PRIMARY KEY, email text NOT NULL, "emailVerified" boolean NOT NULL);
CREATE TABLE "session" (
    id text PRIMARY KEY,
    "userId" text NOT NULL REFERENCES "user"(id),
    "expiresAt" timestamptz NOT NULL
);
INSERT INTO "user" VALUES
    ('10000000-0000-4000-8000-000000000001', 'table-owner@example.test', true),
    ('10000000-0000-4000-8000-000000000002', 'table-member@example.test', true),
    ('10000000-0000-4000-8000-000000000003', 'table-outsider@example.test', true);
INSERT INTO "session" VALUES
    ('fixture-owner', '10000000-0000-4000-8000-000000000001', now() + interval '4 hours'),
    ('fixture-member', '10000000-0000-4000-8000-000000000002', now() + interval '4 hours'),
    ('fixture-outsider', '10000000-0000-4000-8000-000000000003', now() + interval '4 hours');
GRANT SELECT ON "user", "session" TO feature_auth_login;
COMMIT;

\connect feature_macro
BEGIN;
GRANT SELECT (id, email, macro_user_id, "organizationId", "isAgent") ON "User" TO feature_profile;
GRANT SELECT (id, email) ON macro_user TO feature_profile;
GRANT SELECT (macro_user_id, email, is_verified) ON macro_user_email_verification TO feature_profile;
GRANT SELECT (email) ON "BlockedEmail" TO feature_profile;
COMMIT;
