INSERT INTO macro_user (id, username, email, stripe_customer_id)
VALUES
    ('019b0000-0000-7000-8000-000000000001', 'uploader', 'uploader@example.com', 'stripe-uploader'),
    ('019b0000-0000-7000-8000-000000000002', 'viewer', 'viewer@example.com', 'stripe-viewer');

INSERT INTO "User" (id, email, macro_user_id)
VALUES
    ('macro|uploader@example.com', 'uploader@example.com', '019b0000-0000-7000-8000-000000000001'),
    ('macro|viewer@example.com', 'viewer@example.com', '019b0000-0000-7000-8000-000000000002');
