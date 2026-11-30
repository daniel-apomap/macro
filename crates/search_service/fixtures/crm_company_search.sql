-- Layer on document_titles.sql for the team owner and member.
INSERT INTO macro_user (id, username, email, stripe_customer_id) VALUES
    ('a0000000-0000-0000-0000-000000000003', 'outsider', 'outsider@example.com', 'fixture-outsider'),
    ('a0000000-0000-0000-0000-000000000004', 'unaffiliated', 'unaffiliated@example.com', 'fixture-unaffiliated');
INSERT INTO "User" (id, email, macro_user_id) VALUES
    ('macro|outsider@example.com', 'outsider@example.com', 'a0000000-0000-0000-0000-000000000003'),
    ('macro|unaffiliated@example.com', 'unaffiliated@example.com', 'a0000000-0000-0000-0000-000000000004');
INSERT INTO team (id, name, owner_id) VALUES
    ('b0000000-0000-0000-0000-000000000002', 'Other team', 'macro|outsider@example.com');
INSERT INTO team_user (user_id, team_id, team_role) VALUES
    ('macro|outsider@example.com', 'b0000000-0000-0000-0000-000000000002', 'owner');

INSERT INTO crm_companies (id, team_id, custom_name, hidden, first_interaction, last_interaction) VALUES
    ('aa000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000001',
     'North Custom', false, '2026-01-01 00:00+00', '2026-01-02 00:00+00'),
    ('aa000000-0000-0000-0000-000000000002', 'b0000000-0000-0000-0000-000000000001',
     NULL, false, '2026-01-01 00:00+00', '2026-01-02 00:00+00'),
    ('aa000000-0000-0000-0000-000000000003', 'b0000000-0000-0000-0000-000000000001',
     NULL, false, '2026-01-01 00:00+00', '2026-01-01 00:00+00'),
    ('aa000000-0000-0000-0000-000000000004', 'b0000000-0000-0000-0000-000000000001',
     'North Archive', true, '2026-01-01 00:00+00', '2026-01-03 00:00+00'),
    ('aa000000-0000-0000-0000-000000000005', 'b0000000-0000-0000-0000-000000000002',
     'North Other Team', false, '2026-01-01 00:00+00', '2026-01-04 00:00+00');
INSERT INTO crm_domains (id, company_id, team_id, domain, created_at) VALUES
    ('ab000000-0000-0000-0000-000000000001', 'aa000000-0000-0000-0000-000000000001',
     'b0000000-0000-0000-0000-000000000001', 'custom.example.com', '2026-01-01 00:00+00'),
    ('ab000000-0000-0000-0000-000000000002', 'aa000000-0000-0000-0000-000000000002',
     'b0000000-0000-0000-0000-000000000001', 'directory.example.com', '2026-01-01 00:00+00'),
    ('ab000000-0000-0000-0000-000000000003', 'aa000000-0000-0000-0000-000000000002',
     'b0000000-0000-0000-0000-000000000001', 'alias.example.com', '2026-01-02 00:00+00'),
    ('ab000000-0000-0000-0000-000000000004', 'aa000000-0000-0000-0000-000000000003',
     'b0000000-0000-0000-0000-000000000001', 'north.example.com', '2026-01-01 00:00+00');
INSERT INTO crm_domain_directory (domain, name, description) VALUES
    ('directory.example.com', 'North Directory', 'Primary directory entry'),
    ('alias.example.com', 'Alias Directory', 'Secondary directory entry')
ON CONFLICT (lower(domain)) DO UPDATE
SET name = EXCLUDED.name, description = EXCLUDED.description;
