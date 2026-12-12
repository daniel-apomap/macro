-- Only the MacroDB columns used by the identity bridge and settings routes. Better Auth's own
-- tables are created by its real PostgreSQL migrator, not by this fixture.
CREATE TABLE "User" (
  id text PRIMARY KEY, email text NOT NULL, macro_user_id uuid NOT NULL,
  name text, "group" text, "tutorialComplete" boolean DEFAULT false,
  "hasChromeExt" boolean DEFAULT false, "aiDataConsent" boolean DEFAULT false,
  "createdAt" timestamptz DEFAULT now(), "organizationId" integer,
  "isAgent" boolean NOT NULL DEFAULT false, "deactivatedAt" timestamptz, language text
);
CREATE TABLE macro_user (id uuid PRIMARY KEY, email text NOT NULL, has_trialed boolean DEFAULT false,
  username text UNIQUE, stripe_customer_id text UNIQUE);
CREATE TABLE macro_user_email_verification (
  macro_user_id uuid, email text UNIQUE, is_verified boolean, PRIMARY KEY(macro_user_id, email)
);
CREATE TABLE "RolesOnUsers" ("userId" text, "roleId" text, PRIMARY KEY("userId", "roleId"));
CREATE TABLE "RolesOnPermissions" ("roleId" text, "permissionId" text, PRIMARY KEY("permissionId", "roleId"));
CREATE TABLE "BlockedEmail" (email text PRIMARY KEY);
CREATE TABLE "UserApiKey" (user_id text NOT NULL);
CREATE TABLE calls (id uuid PRIMARY KEY, room_name text NOT NULL);
CREATE TABLE call_participants (call_id uuid, user_id text, left_at timestamptz);
CREATE TABLE call_meetings (user_id text, channel_id uuid, cancelled_at timestamptz);
CREATE TABLE "Permission" (id text PRIMARY KEY, description text NOT NULL);
CREATE TABLE macro_user_info (
  macro_user_id uuid PRIMARY KEY REFERENCES macro_user(id),
  first_name text, last_name text, profile_picture text, profile_picture_hash varchar(40)
);

CREATE TYPE team_role AS ENUM ('member', 'admin', 'owner');
CREATE TYPE seat_plan AS ENUM ('premium', 'business', 'max');
CREATE TABLE team (
  id uuid PRIMARY KEY, owner_id text UNIQUE NOT NULL REFERENCES "User"(id),
  name text NOT NULL, slug varchar(20) NOT NULL CHECK (slug ~ '^[A-Z]+(_[A-Z]+)*$'),
  enterprise boolean NOT NULL DEFAULT false, paying boolean NOT NULL DEFAULT false,
  subscription_id text, seat_count integer NOT NULL DEFAULT 0,
  auto_join_domain text, allow_non_admin_invites boolean NOT NULL DEFAULT true,
  default_link_share text DEFAULT 'TEAM' CHECK (default_link_share IN ('PUBLIC', 'TEAM')),
  language text, prevent_completing_blocked_tasks boolean NOT NULL DEFAULT false
);
CREATE TABLE team_user (
  user_id text UNIQUE NOT NULL REFERENCES "User"(id), team_id uuid NOT NULL REFERENCES team(id),
  team_role team_role NOT NULL, plan seat_plan NOT NULL DEFAULT 'premium',
  crm_access boolean NOT NULL DEFAULT true, seat_included boolean NOT NULL DEFAULT false,
  PRIMARY KEY (user_id, team_id)
);
CREATE INDEX team_user_team_id_idx ON team_user (team_id);
CREATE TABLE team_invite (
  id uuid PRIMARY KEY, email text NOT NULL, team_id uuid NOT NULL REFERENCES team(id),
  team_role team_role NOT NULL DEFAULT 'member', invited_by text NOT NULL REFERENCES "User"(id),
  created_at timestamp(3) NOT NULL DEFAULT now(), last_sent_at timestamp(3) NOT NULL DEFAULT now(),
  is_agent boolean NOT NULL DEFAULT false, UNIQUE (email, team_id)
);
CREATE INDEX team_invite_email_idx ON team_invite (email);
CREATE INDEX team_invite_team_id_idx ON team_invite (team_id);

CREATE TYPE comms_participant_role AS ENUM ('owner', 'admin', 'member');
CREATE TABLE comms_channels (
  id uuid PRIMARY KEY, team_id uuid REFERENCES team(id), auto_join_team boolean NOT NULL DEFAULT false,
  profile_picture_id uuid, owner_id text
);
CREATE INDEX idx_comms_channels_team_id ON comms_channels (team_id) WHERE team_id IS NOT NULL;
CREATE TABLE comms_channel_participants (
  channel_id uuid REFERENCES comms_channels(id), user_id text NOT NULL,
  role comms_participant_role NOT NULL, joined_at timestamptz NOT NULL DEFAULT now(),
  left_at timestamptz, PRIMARY KEY (channel_id, user_id)
);
CREATE INDEX idx_comms_cp_active_by_user_channel
  ON comms_channel_participants (user_id, channel_id) WHERE left_at IS NULL;

-- Only the columns needed to install the disabled static file binding triggers.
CREATE TABLE comms_attachments (entity_type text, entity_id text, message_id uuid);
CREATE TABLE "ChatAttachment" (entity_type text, entity_id uuid, "chatId" text, "messageId" text);
-- Only the columns that choose an employee's IMAP link.
CREATE TABLE email_links (
  id uuid PRIMARY KEY, macro_id text NOT NULL, email_address varchar(320) NOT NULL,
  provider text NOT NULL, disconnect_requested_at timestamptz, deleting_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
