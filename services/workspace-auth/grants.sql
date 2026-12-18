-- Run with psql as the MacroDB owner after MacroDB migrations. Set
-- profile_role and settings_role to two existing, dedicated runtime roles.
\set ON_ERROR_STOP on
BEGIN;

-- Do not silently turn the identity reader into a writer.
SELECT 1 / (:'profile_role' <> :'settings_role')::integer;

GRANT CONNECT ON DATABASE :"DBNAME" TO :"profile_role", :"settings_role";
GRANT USAGE ON SCHEMA public TO :"profile_role", :"settings_role";

GRANT SELECT (id, email, macro_user_id, "isAgent", "deactivatedAt") ON public."User"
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
GRANT USAGE ON SCHEMA workspace_static_files TO :"profile_role", :"settings_role";
GRANT SELECT (file_id, owner_id, purpose, profile_subject, is_uploaded) ON workspace_static_files.files
  TO :"profile_role", :"settings_role";

GRANT SELECT (id, name, slug, owner_id, enterprise, default_link_share, language,
              prevent_completing_blocked_tasks)
  ON public.team TO :"profile_role", :"settings_role";
GRANT SELECT (user_id, team_id, team_role) ON public.team_user
  TO :"profile_role", :"settings_role";
GRANT SELECT (plan, crm_access) ON public.team_user TO :"profile_role";

GRANT UPDATE (language, "tutorialComplete", "aiDataConsent")
  ON public."User" TO :"settings_role";
-- The picture upsert reads EXCLUDED values, which needs SELECT on them.
GRANT SELECT (macro_user_id, first_name, last_name, profile_picture, profile_picture_hash),
      INSERT (macro_user_id, first_name, last_name, profile_picture, profile_picture_hash),
      UPDATE (first_name, last_name, profile_picture, profile_picture_hash)
  ON public.macro_user_info TO :"settings_role";
GRANT SELECT (paying, subscription_id, seat_count),
      UPDATE (name, slug, language, default_link_share, seat_count)
  ON public.team TO :"settings_role";
GRANT INSERT (user_id, team_id, team_role, crm_access), UPDATE (team_role, crm_access)
  ON public.team_user TO :"settings_role";

GRANT SELECT (id, team_id, email, team_role, invited_by, created_at, last_sent_at, is_agent)
  ON public.team_invite TO :"profile_role", :"settings_role";
GRANT SELECT (workspace_crm_access),
      INSERT (id, team_id, email, invited_by, created_at, last_sent_at, workspace_crm_access),
      UPDATE (last_sent_at, invited_by, workspace_crm_access), DELETE
  ON public.team_invite TO :"settings_role";

GRANT SELECT (id, team_id, auto_join_team) ON public.comms_channels TO :"settings_role";
GRANT SELECT (channel_id, user_id, role, left_at),
      INSERT (channel_id, user_id, role), UPDATE (role, joined_at, left_at)
  ON public.comms_channel_participants TO :"settings_role";

-- Only the settings writer may call guarded team operations. Neither runtime
-- role can inspect the bootstrap receipt or delete team_user rows directly.
GRANT USAGE ON SCHEMA workspace_auth TO :"settings_role";
GRANT EXECUTE ON FUNCTION workspace_auth.create_first_team(UUID, TEXT, TEXT, UUID, TEXT)
  TO :"settings_role";
GRANT EXECUTE ON FUNCTION workspace_auth.remove_team_member(TEXT, UUID, TEXT, UUID, TEXT)
  TO :"settings_role";
GRANT USAGE ON SCHEMA workspace_employees TO :"settings_role";
GRANT EXECUTE ON FUNCTION workspace_employees.take_ownership(text,uuid,text,uuid,text)
  TO :"settings_role";
GRANT EXECUTE ON FUNCTION workspace_employees.create_profile(uuid,uuid,uuid,text,text,text)
  TO :"settings_role";
GRANT EXECUTE ON FUNCTION workspace_employees.removed_profile(text) TO :"settings_role";
GRANT EXECUTE ON FUNCTION workspace_employees.offboard(text,uuid,text,uuid,text),
    workspace_employees.revoke_offboard(uuid,text) TO :"settings_role";
GRANT SELECT (user_id,team_id,subject,creation_id,login_pending,provider,calendar_url),
      INSERT (user_id,team_id,subject,creation_id,login_pending,provider,calendar_url,sealed_credentials),
      UPDATE (login_pending,provider,calendar_url,sealed_credentials)
  ON workspace_employees.account TO :"settings_role";
-- The employee's IMAP inbox id names their calendar account for status
-- reads and removal. Only the fields that choose the link, never its mail.
GRANT SELECT (id, macro_id, email_address, provider, disconnect_requested_at,
              deleting_at, created_at)
  ON public.email_links TO :"settings_role";
-- Workspace feature values. The writer also serves their reads, because the
-- reader has no usage on this schema.
GRANT SELECT (key, enabled), INSERT (key, enabled, updated_by),
      UPDATE (enabled, updated_by, updated_at), DELETE
  ON workspace_auth.feature_flags TO :"settings_role";
-- The workspace AI model policy, which the chat agent's own login also reads.
-- As with feature values, the writer serves reads and the reader gets nothing.
-- The singleton upsert needs SELECT on its conflict column.
GRANT USAGE ON SCHEMA workspace_ai TO :"settings_role";
GRANT SELECT (singleton, allowed_models, default_model, default_efforts,
              routine_efforts),
      INSERT (allowed_models, default_model, default_efforts, routine_efforts,
              updated_by),
      UPDATE (allowed_models, default_model, default_efforts, routine_efforts,
              updated_by, updated_at)
  ON workspace_ai.model_policy TO :"settings_role";
SELECT workspace_auth.assert_team_bootstrap_grants(
    quote_ident(:'profile_role')::regrole, quote_ident(:'settings_role')::regrole
);

COMMIT;
