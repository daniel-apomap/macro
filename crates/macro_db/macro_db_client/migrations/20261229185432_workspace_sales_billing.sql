SET LOCAL lock_timeout = '5s';

-- What the forecast needs from the payment service, as amounts only: no
-- customer data beyond the address a contract is matched to a quote with.
-- Replaced as a whole by every refresh.
CREATE TABLE workspace_sales.billing_snapshots (
    team_id UUID PRIMARY KEY,
    provider TEXT NOT NULL CHECK (provider IN ('stripe', 'mollie')),
    snapshot JSONB NOT NULL CHECK (jsonb_typeof(snapshot) = 'object'),
    fetched_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
REVOKE ALL ON ALL TABLES IN SCHEMA workspace_sales FROM PUBLIC;
