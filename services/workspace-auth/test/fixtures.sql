-- Only the MacroDB columns used by the identity bridge. Better Auth's own
-- tables are created by its real PostgreSQL migrator, not by this fixture.
CREATE TABLE "User" (
  id text PRIMARY KEY, email text NOT NULL, macro_user_id uuid NOT NULL,
  name text, "group" text, "tutorialComplete" boolean DEFAULT false,
  "hasChromeExt" boolean DEFAULT false, "aiDataConsent" boolean DEFAULT false,
  "createdAt" timestamptz DEFAULT now(), "organizationId" integer,
  "isAgent" boolean NOT NULL DEFAULT false
);
CREATE TABLE macro_user (id uuid PRIMARY KEY, email text NOT NULL, has_trialed boolean DEFAULT false);
CREATE TABLE macro_user_email_verification (
  macro_user_id uuid, email text, is_verified boolean, PRIMARY KEY(macro_user_id, email)
);
CREATE TABLE "RolesOnUsers" ("userId" text, "roleId" text, PRIMARY KEY("userId", "roleId"));
CREATE TABLE "RolesOnPermissions" ("roleId" text, "permissionId" text, PRIMARY KEY("permissionId", "roleId"));
CREATE TABLE "BlockedEmail" (email text PRIMARY KEY);
