-- no-transaction
-- Match workspace-auth's base address block without scanning the directory.
CREATE INDEX CONCURRENTLY workspace_plus_address_guard
    ON macro_user (regexp_replace(email, '[+][^@]*@', '@')) WHERE email LIKE '%+%';
