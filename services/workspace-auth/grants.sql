-- Run with psql as the MacroDB owner after MacroDB migrations. Set
-- profile_role and settings_role to two existing, dedicated runtime roles.
\set ON_ERROR_STOP on
BEGIN;

-- Do not silently turn the identity reader into a writer.
SELECT 1 / (:'profile_role' <> :'settings_role')::integer;

GRANT CONNECT ON DATABASE :"DBNAME" TO :"profile_role", :"settings_role";
GRANT USAGE ON SCHEMA public TO :"profile_role", :"settings_role";

GRANT SELECT (id, email, macro_user_id, "isAgent") ON public."User"
  TO :"profile_role", :"settings_role";
GRANT SELECT (id, email) ON public.macro_user TO :"profile_role", :"settings_role";
GRANT SELECT (macro_user_id, email, is_verified) ON public.macro_user_email_verification
  TO :"profile_role", :"settings_role";
GRANT SELECT (email) ON public."BlockedEmail" TO :"profile_role", :"settings_role";

GRANT SELECT (name, "group", "tutorialComplete", "hasChromeExt", "aiDataConsent",
              "createdAt", "organizationId", language) ON public."User" TO :"profile_role";
GRANT SELECT (has_trialed) ON public.macro_user TO :"profile_role";
GRANT SELECT ("userId", "roleId") ON public."RolesOnUsers" TO :"profile_role";
GRANT SELECT ("roleId", "permissionId") ON public."RolesOnPermissions" TO :"profile_role";
GRANT SELECT (id, description) ON public."Permission" TO :"profile_role";
GRANT SELECT (macro_user_id, first_name, last_name, profile_picture, profile_picture_hash)
  ON public.macro_user_info TO :"profile_role";

GRANT SELECT (id, name, slug, owner_id, enterprise, default_link_share, language)
  ON public.team TO :"profile_role", :"settings_role";
GRANT SELECT (user_id, team_id, team_role) ON public.team_user
  TO :"profile_role", :"settings_role";
GRANT SELECT (plan, crm_access) ON public.team_user TO :"profile_role";

GRANT UPDATE (language, "tutorialComplete", "aiDataConsent")
  ON public."User" TO :"settings_role";
GRANT SELECT (macro_user_id, first_name, last_name),
      INSERT (macro_user_id, first_name, last_name), UPDATE (first_name, last_name)
  ON public.macro_user_info TO :"settings_role";
GRANT UPDATE (name, slug, language, default_link_share)
  ON public.team TO :"settings_role";
GRANT UPDATE (team_role) ON public.team_user TO :"settings_role";

COMMIT;
