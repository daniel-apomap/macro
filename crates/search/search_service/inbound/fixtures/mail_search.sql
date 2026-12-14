INSERT INTO email_links (id, macro_id, fusionauth_user_id, email_address, provider)
VALUES ('b1000000-0000-0000-0000-000000000001', 'macro|owner@example.com', 'fixture', 'owner@example.com', 'GMAIL');
INSERT INTO macro_user_links (primary_macro_id, child_macro_id, link_id)
VALUES ('macro|viewer@example.com', 'macro|owner@example.com', 'b1000000-0000-0000-0000-000000000001');
INSERT INTO email_threads (id, link_id, updated_at, is_signal)
SELECT id, 'b1000000-0000-0000-0000-000000000001', stamp, true FROM (VALUES
    ('b2000000-0000-0000-0000-000000000001'::uuid, now()),
    ('b2000000-0000-0000-0000-000000000002', now() - interval '1 day'),
    ('b2000000-0000-0000-0000-000000000003', now() - interval '2 days'),
    ('b2000000-0000-0000-0000-000000000004', now() - interval '3 days')
) t(id, stamp);
INSERT INTO email_messages (id, thread_id, link_id, subject, body_text, mailbox_state)
SELECT id, id, 'b1000000-0000-0000-0000-000000000001', subject, body, state FROM (VALUES
    ('b2000000-0000-0000-0000-000000000001'::uuid, 'Invoice total', 'amount', '{}'::jsonb),
    ('b2000000-0000-0000-0000-000000000002', 'Receipt', 'invoice paid', '{}'),
    ('b2000000-0000-0000-0000-000000000003', 'Workspace sign-in code', 'invoice private-code', '{}'),
    ('b2000000-0000-0000-0000-000000000004', 'Invoice deleted', 'deleted', '{"in_trash":true}')
) m(id, subject, body, state);

UPDATE email_threads SET project_id = 'a1000000-0000-0000-0000-000000000001'
WHERE id = 'b2000000-0000-0000-0000-000000000002';
INSERT INTO email_contacts (id, link_id, email_address, name)
VALUES ('b3000000-0000-0000-0000-000000000001', 'b1000000-0000-0000-0000-000000000001',
        'buyer@example.test', 'Buyer');
INSERT INTO email_message_recipients (message_id, contact_id, recipient_type)
VALUES ('b2000000-0000-0000-0000-000000000002', 'b3000000-0000-0000-0000-000000000001', 'CC');
INSERT INTO email_labels (id, link_id, name, provider_label_id)
VALUES ('b4000000-0000-0000-0000-000000000001', 'b1000000-0000-0000-0000-000000000001', 'Purchases', 'purchases');
INSERT INTO email_message_labels (message_id, label_id)
VALUES ('b2000000-0000-0000-0000-000000000002', 'b4000000-0000-0000-0000-000000000001');
UPDATE email_messages SET body_text = body_text || repeat(' ', 17000) || 'historic-reference',
    internal_date_ts = '2021-01-01', sent_at = '2021-01-01'
WHERE id = 'b2000000-0000-0000-0000-000000000002';
INSERT INTO email_messages (id, thread_id, link_id, subject, internal_date_ts, mailbox_state)
SELECT ('b5000000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid,
    'b2000000-0000-0000-0000-000000000002', 'b1000000-0000-0000-0000-000000000001',
    'Newer reply', '2022-01-01'::timestamptz + n * interval '1 minute', '{}'
FROM generate_series(1, 40) n;
