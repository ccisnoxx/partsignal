-- P1: 轻量文章 AI 生成持久化 Job/Outbox，保证并发同键不重复调外部模型、崩溃可追踪、同键异参返回冲突。

CREATE TABLE article_ai_draft_jobs (
    id UUID NOT NULL,
    actor_id UUID NOT NULL,
    idempotency_key VARCHAR(128) NOT NULL,
    request_hash VARCHAR(64) NOT NULL,
    product_id UUID NOT NULL,
    product_facts_revision INTEGER NOT NULL,
    ai_channel_id UUID NULL,
    ai_model_id UUID NULL,
    platform_prompt_version_id UUID NULL,
    frozen_product_snapshot JSONB NOT NULL,
    frozen_prompt_snapshot JSONB NOT NULL,
    frozen_model_snapshot JSONB NOT NULL,
    status VARCHAR(24) NOT NULL DEFAULT 'RUNNING',
    provider_call_state VARCHAR(24) NOT NULL DEFAULT 'NOT_STARTED',
    lease_token UUID NULL,
    lease_expires_at TIMESTAMPTZ NULL,
    attempt_count INTEGER NOT NULL DEFAULT 1,
    article_id UUID NULL,
    snapshot_id UUID NULL,
    provider_request_id TEXT NULL,
    response_duration_ms INTEGER NULL,
    prompt_tokens INTEGER NULL,
    completion_tokens INTEGER NULL,
    total_tokens INTEGER NULL,
    error_code VARCHAR(80) NULL,
    error_summary TEXT NULL,
    request_id VARCHAR(128) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    finished_at TIMESTAMPTZ NULL,
    CONSTRAINT pk_article_ai_draft_jobs PRIMARY KEY (id),
    CONSTRAINT uq_article_ai_jobs_actor_key UNIQUE (actor_id, idempotency_key),
    CONSTRAINT fk_article_ai_jobs_actor FOREIGN KEY (actor_id)
        REFERENCES users (id) ON DELETE RESTRICT,
    CONSTRAINT fk_article_ai_jobs_product FOREIGN KEY (product_id)
        REFERENCES products (id) ON DELETE RESTRICT,
    CONSTRAINT fk_article_ai_jobs_channel FOREIGN KEY (ai_channel_id)
        REFERENCES ai_channels (id) ON DELETE SET NULL,
    CONSTRAINT fk_article_ai_jobs_model FOREIGN KEY (ai_model_id)
        REFERENCES ai_models (id) ON DELETE SET NULL,
    CONSTRAINT fk_article_ai_jobs_prompt FOREIGN KEY (platform_prompt_version_id)
        REFERENCES platform_prompt_versions (id) ON DELETE SET NULL,
    CONSTRAINT fk_article_ai_jobs_article FOREIGN KEY (article_id)
        REFERENCES articles (id) ON DELETE RESTRICT,
    CONSTRAINT fk_article_ai_jobs_snapshot FOREIGN KEY (snapshot_id)
        REFERENCES article_ai_generation_snapshots (id) ON DELETE RESTRICT,
    CONSTRAINT ck_article_ai_jobs_key CHECK (
        length(btrim(idempotency_key)) BETWEEN 1 AND 128
    ),
    CONSTRAINT ck_article_ai_jobs_request_hash CHECK (
        request_hash ~ '^[0-9a-f]{64}$'
    ),
    CONSTRAINT ck_article_ai_jobs_facts_rev CHECK (
        product_facts_revision >= 0
    ),
    CONSTRAINT ck_article_ai_jobs_public_snapshot CHECK (
        jsonb_typeof(frozen_product_snapshot) = 'object'
        AND frozen_product_snapshot->>'facts_classification' = 'PUBLIC'
        AND jsonb_typeof(frozen_prompt_snapshot) = 'object'
        AND jsonb_typeof(frozen_model_snapshot) = 'object'
    ),
    CONSTRAINT ck_article_ai_jobs_status CHECK (
        status IN ('RUNNING', 'COMPLETED', 'FAILED')
    ),
    CONSTRAINT ck_article_ai_jobs_provider_state CHECK (
        provider_call_state IN ('NOT_STARTED', 'SENT', 'SUCCEEDED', 'FAILED', 'UNKNOWN')
    ),
    CONSTRAINT ck_article_ai_jobs_attempts CHECK (
        attempt_count >= 1
    ),
    CONSTRAINT ck_article_ai_jobs_lease CHECK (
        (status = 'RUNNING' AND lease_token IS NOT NULL AND lease_expires_at IS NOT NULL)
        OR (status <> 'RUNNING' AND lease_token IS NULL AND lease_expires_at IS NULL)
    ),
    CONSTRAINT ck_article_ai_jobs_completed CHECK (
        (
            status = 'COMPLETED'
            AND article_id IS NOT NULL
            AND snapshot_id IS NOT NULL
            AND provider_call_state = 'SUCCEEDED'
            AND error_code IS NULL
            AND finished_at IS NOT NULL
        )
        OR (status <> 'COMPLETED')
    ),
    CONSTRAINT ck_article_ai_jobs_failed CHECK (
        (
            status = 'FAILED'
            AND error_code IS NOT NULL
            AND length(btrim(error_code)) > 0
            AND finished_at IS NOT NULL
        )
        OR (status <> 'FAILED')
    ),
    CONSTRAINT ck_article_ai_jobs_metrics CHECK (
        (response_duration_ms IS NULL OR response_duration_ms >= 0)
        AND (prompt_tokens IS NULL OR prompt_tokens >= 0)
        AND (completion_tokens IS NULL OR completion_tokens >= 0)
        AND (total_tokens IS NULL OR total_tokens >= 0)
    ),
    CONSTRAINT ck_article_ai_jobs_request_id CHECK (
        length(btrim(request_id)) BETWEEN 1 AND 128
    )
);

CREATE INDEX ix_article_ai_jobs_product ON article_ai_draft_jobs (product_id, created_at DESC);
CREATE INDEX ix_article_ai_jobs_running_lease
    ON article_ai_draft_jobs (lease_expires_at, id)
    WHERE status = 'RUNNING';
CREATE INDEX ix_article_ai_jobs_article
    ON article_ai_draft_jobs (article_id)
    WHERE article_id IS NOT NULL;

CREATE OR REPLACE FUNCTION article_guard_ai_draft_job() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION '文章 AI 生成任务记录不可删除'
            USING ERRCODE = '23514', CONSTRAINT = 'ck_article_ai_jobs_immutable';
    END IF;

    IF TG_OP = 'UPDATE' THEN
        IF OLD.status IN ('COMPLETED', 'FAILED') THEN
            IF (
                NEW.ai_channel_id IS DISTINCT FROM OLD.ai_channel_id
                AND NEW.ai_channel_id IS NOT NULL
            ) OR (
                NEW.ai_model_id IS DISTINCT FROM OLD.ai_model_id
                AND NEW.ai_model_id IS NOT NULL
            ) OR (
                NEW.platform_prompt_version_id IS DISTINCT FROM OLD.platform_prompt_version_id
                AND NEW.platform_prompt_version_id IS NOT NULL
            ) OR (
                to_jsonb(NEW) - ARRAY['ai_channel_id', 'ai_model_id', 'platform_prompt_version_id']
                IS DISTINCT FROM
                to_jsonb(OLD) - ARRAY['ai_channel_id', 'ai_model_id', 'platform_prompt_version_id']
            ) THEN
                RAISE EXCEPTION '已终结的文章 AI 生成任务不可修改或回退'
                    USING ERRCODE = '23514', CONSTRAINT = 'ck_article_ai_jobs_terminal';
            END IF;
            RETURN NEW;
        END IF;

        IF ROW(
            NEW.id,
            NEW.actor_id,
            NEW.idempotency_key,
            NEW.request_hash,
            NEW.product_id,
            NEW.product_facts_revision,
            NEW.frozen_product_snapshot,
            NEW.frozen_prompt_snapshot,
            NEW.frozen_model_snapshot,
            NEW.request_id,
            NEW.created_at
        ) IS DISTINCT FROM ROW(
            OLD.id,
            OLD.actor_id,
            OLD.idempotency_key,
            OLD.request_hash,
            OLD.product_id,
            OLD.product_facts_revision,
            OLD.frozen_product_snapshot,
            OLD.frozen_prompt_snapshot,
            OLD.frozen_model_snapshot,
            OLD.request_id,
            OLD.created_at
        ) THEN
            RAISE EXCEPTION '文章 AI 生成任务身份与冻结输入不可更改'
                USING ERRCODE = '23514', CONSTRAINT = 'ck_article_ai_jobs_immutable';
        END IF;

        IF NEW.attempt_count < OLD.attempt_count THEN
            RAISE EXCEPTION '文章 AI 生成任务尝试次数不可倒退'
                USING ERRCODE = '23514', CONSTRAINT = 'ck_article_ai_jobs_attempts';
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

CREATE TRIGGER trg_article_ai_draft_jobs_guard
    BEFORE INSERT OR UPDATE OR DELETE ON article_ai_draft_jobs
    FOR EACH ROW EXECUTE FUNCTION article_guard_ai_draft_job();

-- 收紧 article_ai_generation_snapshots：将幂等键唯一范围与操作者绑定，并关联持久化 Job。
ALTER TABLE article_ai_generation_snapshots
    DROP CONSTRAINT IF EXISTS uq_article_ai_snap_idempotency;

ALTER TABLE article_ai_generation_snapshots
    ADD CONSTRAINT uq_article_ai_snap_actor_key UNIQUE (created_by, idempotency_key);

ALTER TABLE article_ai_generation_snapshots
    ADD COLUMN IF NOT EXISTS job_id UUID NULL
        CONSTRAINT fk_article_ai_snap_job REFERENCES article_ai_draft_jobs (id) ON DELETE RESTRICT;

CREATE UNIQUE INDEX IF NOT EXISTS uq_article_ai_snap_job
    ON article_ai_generation_snapshots (job_id)
    WHERE job_id IS NOT NULL;

CREATE OR REPLACE FUNCTION partsignal_guard_article_ai_snapshot_row() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'append-only ledger table % cannot be modified or deleted', TG_TABLE_NAME
            USING ERRCODE = '55000';
    END IF;
    IF ROW(
        NEW.id, NEW.article_id, NEW.article_revision_id, NEW.product_id, NEW.idempotency_key,
        NEW.job_id, NEW.product_facts_classification, NEW.product_facts_markdown_snapshot,
        NEW.rendered_messages_snapshot, NEW.provider_model_snapshot,
        NEW.cost_amount, NEW.cost_currency, NEW.created_by, NEW.created_at
    ) IS DISTINCT FROM ROW(
        OLD.id, OLD.article_id, OLD.article_revision_id, OLD.product_id, OLD.idempotency_key,
        OLD.job_id, OLD.product_facts_classification, OLD.product_facts_markdown_snapshot,
        OLD.rendered_messages_snapshot, OLD.provider_model_snapshot,
        OLD.cost_amount, OLD.cost_currency, OLD.created_by, OLD.created_at
    ) OR (
        NEW.prompt_template_version_id IS DISTINCT FROM OLD.prompt_template_version_id
        AND NEW.prompt_template_version_id IS NOT NULL
    ) OR (
        NEW.ai_channel_id IS DISTINCT FROM OLD.ai_channel_id
        AND NEW.ai_channel_id IS NOT NULL
    ) OR (
        NEW.ai_model_id IS DISTINCT FROM OLD.ai_model_id
        AND NEW.ai_model_id IS NOT NULL
    ) THEN
        RAISE EXCEPTION 'append-only ledger table % cannot be modified or deleted', TG_TABLE_NAME
            USING ERRCODE = '55000';
    END IF;
    RETURN NEW;
END;
$$;
