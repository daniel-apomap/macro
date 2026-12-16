SET LOCAL lock_timeout = '2s';

-- Questions asked during one live session (room) of a call. A poll takes
-- votes only while that session runs and nobody has closed it, so a resumed
-- meeting never reopens an earlier session's poll.
CREATE TABLE workspace_call_polls (
    id uuid PRIMARY KEY,
    call_id uuid NOT NULL REFERENCES call_entities(id) ON DELETE CASCADE,
    room_name text NOT NULL,
    question text NOT NULL CHECK (char_length(question) BETWEEN 1 AND 300),
    options text[] NOT NULL CHECK (cardinality(options) BETWEEN 2 AND 10),
    multiple_choice boolean NOT NULL,
    anonymous boolean NOT NULL,
    created_by text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    closed_at timestamptz
);

CREATE INDEX workspace_call_polls_call
    ON workspace_call_polls (call_id, created_at);

-- One ballot per voter and poll, replaced when the voter changes their mind.
-- A voter is a Macro account or a call guest, never both; guests keep the
-- name they joined under.
CREATE TABLE workspace_call_poll_votes (
    poll_id uuid NOT NULL REFERENCES workspace_call_polls(id) ON DELETE CASCADE,
    user_id text,
    guest_id uuid,
    guest_name text,
    choices smallint[] NOT NULL CHECK (cardinality(choices) BETWEEN 1 AND 10),
    voted_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT workspace_call_poll_votes_one_voter
        CHECK ((user_id IS NULL) <> (guest_id IS NULL)),
    CONSTRAINT workspace_call_poll_votes_guest_name
        CHECK ((guest_id IS NULL) = (guest_name IS NULL))
);

CREATE UNIQUE INDEX workspace_call_poll_votes_user
    ON workspace_call_poll_votes (poll_id, user_id)
    WHERE user_id IS NOT NULL;
CREATE UNIQUE INDEX workspace_call_poll_votes_guest
    ON workspace_call_poll_votes (poll_id, guest_id)
    WHERE guest_id IS NOT NULL;
