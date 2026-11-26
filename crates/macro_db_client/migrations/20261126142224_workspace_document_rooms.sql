-- The FK briefly locks Document. No existing documents are scanned, migrated
-- or assumed to have a private room.
SET LOCAL lock_timeout = '2s';
CREATE SCHEMA workspace_sync;
CREATE TABLE workspace_sync.rooms (
    document_id text PRIMARY KEY REFERENCES "Document"(id) ON DELETE CASCADE,
    checkpoint bytea NOT NULL,
    checkpoint_seq bigint NOT NULL DEFAULT 0,
    head bigint NOT NULL DEFAULT 0 CHECK (head >= checkpoint_seq)
);
CREATE TABLE workspace_sync.updates (
    document_id text NOT NULL REFERENCES workspace_sync.rooms ON DELETE CASCADE,
    seq bigint NOT NULL,
    delta bytea NOT NULL,
    PRIMARY KEY (document_id, seq)
);
CREATE TABLE workspace_sync.peers (
    document_id text NOT NULL REFERENCES workspace_sync.rooms ON DELETE CASCADE,
    peer text NOT NULL,
    author text NOT NULL,
    PRIMARY KEY (document_id, peer)
);
