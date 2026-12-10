SET LOCAL lock_timeout = '2s';

-- The reasoning effort agent turns on each model run at when the chat has not
-- chosen one, set by a team owner or admin in Settings → AI models: a JSON
-- object from `provider/model` routing id to effort. A model without an entry
-- runs at its provider's default. workspace-auth stores only allowed catalog
-- models with an effort ai-models.json lists for them; readers ignore entries
-- that no longer fit, such as a model since disallowed.
--
-- The table is one row, so adding the checked column scans nothing large.
-- Column grants come from the two grants.sql files, as for the other columns.
ALTER TABLE workspace_ai.model_policy
    ADD COLUMN default_efforts JSONB NOT NULL DEFAULT '{}'::jsonb
    CONSTRAINT model_policy_default_efforts_check CHECK (
        jsonb_typeof(default_efforts) = 'object'
        AND NOT jsonb_path_exists(
            default_efforts,
            '$.* ? (@.type() != "string" || !(@ like_regex "^(none|minimal|low|medium|high|xhigh|max)$"))',
            '{}',
            true
        )
    );
