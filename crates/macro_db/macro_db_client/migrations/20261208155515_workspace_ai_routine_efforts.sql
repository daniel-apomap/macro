SET LOCAL lock_timeout = '2s';

-- The reasoning effort routine turns on each model run at when the routine's
-- chat has not chosen one: a routine's runs and the hidden session drafting a
-- routine. Set by a team owner or admin in Settings → AI models as a JSON
-- object from `provider/model` routing id to effort, like default_efforts. A
-- model without an entry falls back to its default_efforts entry, then to its
-- provider's default. workspace-auth stores only allowed catalog models with
-- an effort ai-models.json lists for them; readers ignore entries that no
-- longer fit.
--
-- The table is one row, so adding the checked column scans nothing large.
-- Column grants come from the two grants.sql files, as for the other columns.
ALTER TABLE workspace_ai.model_policy
    ADD COLUMN routine_efforts JSONB NOT NULL DEFAULT '{}'::jsonb
    CONSTRAINT model_policy_routine_efforts_check CHECK (
        jsonb_typeof(routine_efforts) = 'object'
        AND NOT jsonb_path_exists(
            routine_efforts,
            '$.* ? (@.type() != "string" || !(@ like_regex "^(none|minimal|low|medium|high|xhigh|max)$"))',
            '{}',
            true
        )
    );
