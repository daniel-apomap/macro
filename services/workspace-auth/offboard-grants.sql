-- Dedicated NOINHERIT login for offboard-pending only, never the web roles.
\set ON_ERROR_STOP on
BEGIN;
SELECT 1 / (NOT pg_has_role(:'profile_role', :'offboard_role', 'MEMBER')
            AND NOT pg_has_role(:'settings_role', :'offboard_role', 'MEMBER'))::integer;
GRANT CONNECT ON DATABASE :"DBNAME" TO :"offboard_role";
GRANT USAGE ON SCHEMA public, workspace_employees TO :"offboard_role";
GRANT SELECT (receipt, subject, email, retry_at), UPDATE (retry_at), DELETE
    ON workspace_employees.pending_offboard TO :"offboard_role";
GRANT SELECT (id, email, macro_user_id, "isAgent") ON public."User" TO :"offboard_role";
GRANT SELECT (id, email) ON public.macro_user TO :"offboard_role";
GRANT SELECT (email) ON public."BlockedEmail" TO :"offboard_role";
GRANT EXECUTE ON FUNCTION workspace_employees.revoke_offboard(uuid,text) TO :"offboard_role";
GRANT SELECT (user_id, call_id, left_at) ON public.call_participants TO :"offboard_role";
GRANT SELECT (id, room_name) ON public.calls TO :"offboard_role";
COMMIT;
