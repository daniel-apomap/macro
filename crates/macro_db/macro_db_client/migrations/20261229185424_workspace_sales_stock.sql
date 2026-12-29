SET LOCAL lock_timeout = '5s';

-- What lies on the shelf. Its own list, since one catalogue item can ship many
-- of a product (a pack of fifty) and one product can be sold as several items.
CREATE TABLE workspace_sales.products (
    id UUID PRIMARY KEY,
    team_id UUID NOT NULL,
    name TEXT NOT NULL CHECK (name <> ''),
    supplier TEXT NOT NULL DEFAULT '',
    purchase_price INTEGER NOT NULL DEFAULT 0 CHECK (purchase_price >= 0),
    -- Restock when fewer than this are free.
    minimum INTEGER NOT NULL DEFAULT 0 CHECK (minimum >= 0),
    -- Each unit has a serial number, so it is tracked as a device.
    has_serials BOOLEAN NOT NULL DEFAULT FALSE,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    -- The sum of the product's movements, kept in the same transaction.
    on_hand INTEGER NOT NULL DEFAULT 0 CHECK (on_hand >= 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (team_id, name)
);

-- Which catalogue items ship the product, and how many of it. The item is an
-- id inside the catalogue document, so it has no foreign key.
CREATE TABLE workspace_sales.product_items (
    team_id UUID NOT NULL,
    item_id TEXT NOT NULL,
    product_id UUID NOT NULL REFERENCES workspace_sales.products (id) ON DELETE CASCADE,
    quantity INTEGER NOT NULL CHECK (quantity > 0),
    PRIMARY KEY (team_id, item_id, product_id)
);
CREATE INDEX product_items_product_idx ON workspace_sales.product_items (product_id);

CREATE TABLE workspace_sales.orders (
    id UUID PRIMARY KEY,
    team_id UUID NOT NULL,
    number TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('customer', 'supply')),
    -- customer: new, packing, shipped, paid. supply: ordered, received.
    status TEXT NOT NULL CHECK (
        (kind = 'customer' AND status IN ('new', 'packing', 'shipped', 'paid', 'cancelled'))
        OR (kind = 'supply' AND status IN ('ordered', 'received', 'cancelled'))
    ),
    -- Set for a customer's order, as on a quote.
    company_id UUID,
    recipient JSONB,
    supplier TEXT NOT NULL DEFAULT '',
    quote_id UUID REFERENCES workspace_sales.quotes (id),
    -- The order this one delivers the rest of.
    parent_id UUID REFERENCES workspace_sales.orders (id),
    note TEXT NOT NULL DEFAULT '',
    -- Someone is getting a label right now; free again when it is over.
    shipping_until TIMESTAMPTZ,
    shipped_at TIMESTAMPTZ,
    created_by TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (team_id, number),
    CHECK ((kind = 'customer') = (company_id IS NOT NULL AND recipient IS NOT NULL))
);
CREATE INDEX orders_recent_idx ON workspace_sales.orders (team_id, created_at DESC);
CREATE INDEX orders_company_idx ON workspace_sales.orders (team_id, company_id) WHERE company_id IS NOT NULL;
CREATE INDEX orders_quote_idx ON workspace_sales.orders (quote_id) WHERE quote_id IS NOT NULL;
CREATE INDEX orders_parent_idx ON workspace_sales.orders (parent_id) WHERE parent_id IS NOT NULL;

CREATE TABLE workspace_sales.order_lines (
    order_id UUID NOT NULL REFERENCES workspace_sales.orders (id) ON DELETE CASCADE,
    product_id UUID NOT NULL REFERENCES workspace_sales.products (id),
    quantity INTEGER NOT NULL CHECK (quantity > 0),
    -- Counted in so far; only for a supply order.
    received INTEGER NOT NULL DEFAULT 0 CHECK (received BETWEEN 0 AND quantity),
    PRIMARY KEY (order_id, product_id)
);
CREATE INDEX order_lines_product_idx ON workspace_sales.order_lines (product_id);

CREATE TABLE workspace_sales.shipments (
    order_id UUID PRIMARY KEY REFERENCES workspace_sales.orders (id),
    carrier TEXT NOT NULL CHECK (carrier <> ''),
    tracking_number TEXT NOT NULL DEFAULT '',
    -- The carrier's label, or a sample while no contract is set up.
    label BYTEA,
    is_sample BOOLEAN NOT NULL DEFAULT FALSE,
    created_by TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Every change of what lies on the shelf. Rows are only added.
CREATE TABLE workspace_sales.stock_movements (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    product_id UUID NOT NULL REFERENCES workspace_sales.products (id),
    quantity INTEGER NOT NULL CHECK (quantity <> 0),
    reason TEXT NOT NULL CHECK (reason IN ('count', 'received', 'shipped', 'returned')),
    note TEXT NOT NULL DEFAULT '',
    order_id UUID REFERENCES workspace_sales.orders (id),
    created_by TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX stock_movements_product_idx ON workspace_sales.stock_movements (product_id, id DESC);

-- One unit with a serial number, wherever it is.
CREATE TABLE workspace_sales.devices (
    id UUID PRIMARY KEY,
    team_id UUID NOT NULL,
    product_id UUID NOT NULL REFERENCES workspace_sales.products (id),
    serial TEXT NOT NULL CHECK (serial <> ''),
    status TEXT NOT NULL
        CHECK (status IN ('in_use', 'return_requested', 'returning', 'in_stock', 'broken', 'replaced')),
    company_id UUID,
    company_name TEXT NOT NULL DEFAULT '',
    since TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (team_id, serial)
);
CREATE INDEX devices_company_idx ON workspace_sales.devices (team_id, company_id) WHERE company_id IS NOT NULL;
CREATE INDEX devices_product_idx ON workspace_sales.devices (product_id);

CREATE TABLE workspace_sales.device_events (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    device_id UUID NOT NULL REFERENCES workspace_sales.devices (id),
    status TEXT NOT NULL,
    company_name TEXT NOT NULL DEFAULT '',
    order_id UUID REFERENCES workspace_sales.orders (id),
    note TEXT NOT NULL DEFAULT '',
    actor TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX device_events_device_idx ON workspace_sales.device_events (device_id, id DESC);

REVOKE ALL ON ALL TABLES IN SCHEMA workspace_sales FROM PUBLIC;
