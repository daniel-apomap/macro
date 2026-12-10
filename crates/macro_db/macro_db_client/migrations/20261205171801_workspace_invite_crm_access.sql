SET LOCAL lock_timeout = '5s';

-- Only workspace-auth consumes this invitation preference. Do not change
-- team_user's upstream default or rewrite anyone's existing membership.
ALTER TABLE public.team_invite
    ADD COLUMN workspace_crm_access boolean NOT NULL DEFAULT false;
