INSERT INTO macro_user (id, username, email, stripe_customer_id) VALUES
    ('018f0000-0000-7000-8000-000000000011', 'owner', 'owner@example.com', 'fixture-owner'),
    ('018f0000-0000-7000-8000-000000000012', 'reader', 'reader@example.com', 'fixture-reader');

INSERT INTO "User" (id, email, macro_user_id)
    SELECT 'macro|' || email, email, id
    FROM macro_user
    WHERE id IN ('018f0000-0000-7000-8000-000000000011', '018f0000-0000-7000-8000-000000000012');

INSERT INTO macro_user_email_verification (macro_user_id, email, is_verified) VALUES
    ('018f0000-0000-7000-8000-000000000011', 'owner@example.com', true),
    ('018f0000-0000-7000-8000-000000000012', 'reader@example.com', true);

INSERT INTO "Document" (id, name, "fileType", owner, "deletedAt") VALUES
    ('018f0000-0000-7000-8000-000000000001', 'Source', 'md', 'macro|owner@example.com', NULL),
    ('018f0000-0000-7000-8000-000000000002', 'Copy', 'md', 'macro|owner@example.com', NULL),
    ('018f0000-0000-7000-8000-000000000003', 'Historical copy', 'md', 'macro|owner@example.com', NULL),
    ('018f0000-0000-7000-8000-000000000004', 'Trashed', 'md', 'macro|owner@example.com', NOW()),
    ('018f0000-0000-7000-8000-000000000005', 'PDF', 'pdf', 'macro|owner@example.com', NULL);

INSERT INTO entity_access (entity_id, entity_type, source_id, source_type, access_level) VALUES
    ('018f0000-0000-7000-8000-000000000001', 'document', 'macro|owner@example.com', 'user', 'owner'),
    ('018f0000-0000-7000-8000-000000000002', 'document', 'macro|owner@example.com', 'user', 'owner'),
    ('018f0000-0000-7000-8000-000000000001', 'document', 'macro|reader@example.com', 'user', 'edit');
