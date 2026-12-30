SET LOCAL lock_timeout = '5s';

-- A teammate's own private channel, where the sales service tells them what a
-- customer asked. The token belongs to a bot that can post in this channel
-- only; it is empty until that bot exists, so a retry never adds a channel.
CREATE TABLE workspace_sales.personal_channels (
    team_id UUID NOT NULL,
    user_id TEXT NOT NULL,
    channel_id UUID NOT NULL,
    sealed_token BYTEA,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (team_id, user_id)
);

REVOKE ALL ON workspace_sales.personal_channels FROM PUBLIC;
