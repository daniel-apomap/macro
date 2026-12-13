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
