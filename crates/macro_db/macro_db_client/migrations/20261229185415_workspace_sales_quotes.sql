SET LOCAL lock_timeout = '5s';

-- What an installation configures in the app: the company on its documents,
-- numbering, terms, and where results go in Macro. The service validates the
-- document (services/workspace-sales/shared/settings.ts).
CREATE TABLE workspace_sales.settings (
    team_id UUID PRIMARY KEY,
    revision INTEGER NOT NULL CHECK (revision > 0),
    settings JSONB NOT NULL CHECK (jsonb_typeof(settings) = 'object'),
    updated_by TEXT NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE workspace_sales.logos (
    team_id UUID PRIMARY KEY,
    media_type TEXT NOT NULL CHECK (media_type IN ('image/png', 'image/jpeg')),
    content BYTEA NOT NULL CHECK (octet_length(content) BETWEEN 1 AND 524288),
    updated_by TEXT NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Credentials of other services, sealed by the service with a key that is not
-- in this database. The app can replace them but never read them back.
CREATE TABLE workspace_sales.connections (
    team_id UUID NOT NULL,
    provider TEXT NOT NULL CHECK (provider IN ('channel', 'dhl', 'stripe', 'mollie')),
    sealed BYTEA NOT NULL,
    updated_by TEXT NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (team_id, provider)
);

-- The next number of each document series.
CREATE TABLE workspace_sales.counters (
    team_id UUID NOT NULL,
    series TEXT NOT NULL CHECK (series IN ('quote', 'order', 'supply')),
    next_number INTEGER NOT NULL CHECK (next_number > 0),
    PRIMARY KEY (team_id, series)
);

CREATE TABLE workspace_sales.quotes (
    id UUID PRIMARY KEY,
    team_id UUID NOT NULL,
    number TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'draft'
        CHECK (status IN ('draft', 'sent', 'accepted', 'declined')),
    -- A company of the CRM. No foreign key: a quote outlives its company, whose
    -- name and address it keeps in `recipient`.
    company_id UUID NOT NULL,
    recipient JSONB NOT NULL,
    selection JSONB NOT NULL,
    note TEXT NOT NULL DEFAULT '',
    discount_reason TEXT NOT NULL DEFAULT '',
    valid_until DATE NOT NULL,
    owner_id TEXT NOT NULL,
    -- Goes up with every edit, so two editors cannot overwrite each other.
    version INTEGER NOT NULL DEFAULT 1,
    -- Set when sent. The price is what the customer sees; the catalogue
    -- revision and day let the service price the options they add.
    catalog_revision INTEGER,
    priced_on DATE,
    price JSONB,
    sent_at TIMESTAMPTZ,
    -- Part of the customer's link, so raising it ends the link sent before.
    link_version INTEGER NOT NULL DEFAULT 1,
    views INTEGER NOT NULL DEFAULT 0,
    last_viewed_at TIMESTAMPTZ,
    decided_at TIMESTAMPTZ,
    -- The deal this quote moves in the CRM pipeline.
    deal_pipeline_id UUID,
    deal_entry_id UUID,
    created_by TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (team_id, number),
    CHECK (status = 'draft' OR status = 'declined'
        OR (price IS NOT NULL AND catalog_revision IS NOT NULL AND priced_on IS NOT NULL AND sent_at IS NOT NULL))
);
CREATE INDEX quotes_recent_idx ON workspace_sales.quotes (team_id, created_at DESC);
CREATE INDEX quotes_company_idx ON workspace_sales.quotes (team_id, company_id, created_at DESC);

-- What happened to a quote. `actor` is a user id, 'customer' or 'macro'.
CREATE TABLE workspace_sales.quote_events (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    quote_id UUID NOT NULL REFERENCES workspace_sales.quotes (id) ON DELETE CASCADE,
    kind TEXT NOT NULL,
    actor TEXT NOT NULL,
    -- An agent acted for `actor`.
    by_agent BOOLEAN NOT NULL DEFAULT FALSE,
    detail JSONB NOT NULL DEFAULT '{}',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX quote_events_quote_idx ON workspace_sales.quote_events (quote_id, id DESC);

-- The document as sent and as signed. Never changed once written: recalling a
-- quote removes the offer, and a signed one stays.
CREATE TABLE workspace_sales.quote_documents (
    quote_id UUID NOT NULL REFERENCES workspace_sales.quotes (id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('offer', 'signed')),
    pdf BYTEA NOT NULL,
    sha256 TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (quote_id, kind)
);

CREATE TABLE workspace_sales.signatures (
    quote_id UUID PRIMARY KEY REFERENCES workspace_sales.quotes (id),
    signer_name TEXT NOT NULL,
    -- The drawn lines (shared/signature.ts), so no image from outside is kept.
    -- NULL when the typed name stands for the signature.
    strokes JSONB,
    -- The document the customer had in front of them.
    offer_sha256 TEXT NOT NULL,
    signed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Work for other services that must arrive although they may be down: deals,
-- channel messages and mails. A task is retried until it is done or given up.
CREATE TABLE workspace_sales.tasks (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    team_id UUID NOT NULL,
    kind TEXT NOT NULL,
    quote_id UUID REFERENCES workspace_sales.quotes (id) ON DELETE CASCADE,
    payload JSONB NOT NULL DEFAULT '{}',
    run_after TIMESTAMPTZ NOT NULL DEFAULT now(),
    attempts INTEGER NOT NULL DEFAULT 0,
    -- A code, never a response: those can hold customer data.
    last_error TEXT,
    status TEXT NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'done', 'failed')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    finished_at TIMESTAMPTZ
);
CREATE INDEX tasks_due_idx ON workspace_sales.tasks (run_after) WHERE status = 'waiting';
CREATE INDEX tasks_quote_idx ON workspace_sales.tasks (quote_id);

REVOKE ALL ON ALL TABLES IN SCHEMA workspace_sales FROM PUBLIC;
