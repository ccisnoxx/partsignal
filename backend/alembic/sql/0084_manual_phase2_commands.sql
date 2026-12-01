-- P1: 人工提交阶段 2 持久化命令（outbox），保持 geo_manual_submissions 不可变并将同步与后台终结统一到唯一状态裁决器

CREATE TABLE geo_manual_phase2_commands (
    submission_identity_hash VARCHAR(64) NOT NULL,
    run_id UUID NOT NULL,
    inline_review_payload JSONB NULL,
    phase2_status VARCHAR(32) NOT NULL DEFAULT 'PENDING',
    analysis_revision_id UUID NULL,
    review_id UUID NULL,
    attempt_count INTEGER NOT NULL DEFAULT 0,
    last_error_code VARCHAR(64) NULL,
    request_id VARCHAR(128) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT pk_geo_manual_phase2_commands PRIMARY KEY (submission_identity_hash),
    CONSTRAINT uq_geo_manual_phase2_commands_run UNIQUE (run_id),
    CONSTRAINT fk_geo_manual_phase2_commands_submission FOREIGN KEY (submission_identity_hash)
        REFERENCES geo_manual_submissions (identity_hash) ON DELETE RESTRICT,
    CONSTRAINT fk_geo_manual_phase2_commands_run FOREIGN KEY (run_id)
        REFERENCES geo_observation_runs (id) ON DELETE RESTRICT,
    CONSTRAINT fk_geo_manual_phase2_commands_analysis FOREIGN KEY (analysis_revision_id)
        REFERENCES geo_analysis_revisions (id) ON DELETE RESTRICT,
    CONSTRAINT fk_geo_manual_phase2_commands_review FOREIGN KEY (review_id)
        REFERENCES geo_run_reviews (id) ON DELETE RESTRICT,
    CONSTRAINT ck_geo_manual_phase2_commands_status CHECK (
        phase2_status IN ('PENDING', 'RUNNING', 'COMPLETED', 'FAILED_RETRYABLE', 'SUPERSEDED')
    ),
    CONSTRAINT ck_geo_manual_phase2_commands_attempts CHECK (attempt_count >= 0),
    CONSTRAINT ck_geo_manual_phase2_commands_request_id CHECK (
        length(btrim(request_id)) BETWEEN 1 AND 128
    ),
    CONSTRAINT ck_geo_manual_phase2_commands_payload CHECK (
        inline_review_payload IS NULL OR jsonb_typeof(inline_review_payload) = 'object'
    ),
    CONSTRAINT ck_geo_manual_phase2_commands_completed CHECK (
        (phase2_status = 'COMPLETED' AND analysis_revision_id IS NOT NULL AND last_error_code IS NULL)
        OR (phase2_status <> 'COMPLETED')
    )
);

CREATE INDEX ix_geo_manual_phase2_commands_active
    ON geo_manual_phase2_commands (phase2_status, updated_at, run_id)
    WHERE phase2_status IN ('PENDING', 'RUNNING', 'FAILED_RETRYABLE');

CREATE INDEX ix_geo_manual_phase2_commands_analysis
    ON geo_manual_phase2_commands (analysis_revision_id)
    WHERE analysis_revision_id IS NOT NULL;

CREATE INDEX ix_geo_manual_phase2_commands_review
    ON geo_manual_phase2_commands (review_id)
    WHERE review_id IS NOT NULL;

CREATE OR REPLACE FUNCTION geo_guard_manual_phase2_command() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
    sub_run UUID;
    analysis_run UUID;
    review_run UUID;
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION '人工阶段2命令记录不可删除'
            USING ERRCODE = '23514', CONSTRAINT = 'ck_geo_manual_phase2_commands_immutable';
    END IF;

    SELECT run_id INTO sub_run
    FROM geo_manual_submissions
    WHERE identity_hash = NEW.submission_identity_hash;

    IF sub_run IS DISTINCT FROM NEW.run_id THEN
        RAISE EXCEPTION '人工阶段2命令必须绑定同运行的人工提交身份'
            USING ERRCODE = '23514', CONSTRAINT = 'ck_geo_manual_phase2_commands_binding';
    END IF;

    IF TG_OP = 'UPDATE' THEN
        IF ROW(
            NEW.submission_identity_hash,
            NEW.run_id,
            NEW.inline_review_payload,
            NEW.request_id,
            NEW.created_at
        ) IS DISTINCT FROM ROW(
            OLD.submission_identity_hash,
            OLD.run_id,
            OLD.inline_review_payload,
            OLD.request_id,
            OLD.created_at
        ) THEN
            RAISE EXCEPTION '人工阶段2命令身份与复核负载不可更改'
                USING ERRCODE = '23514', CONSTRAINT = 'ck_geo_manual_phase2_commands_immutable';
        END IF;

        IF OLD.phase2_status IN ('COMPLETED', 'SUPERSEDED') THEN
            RAISE EXCEPTION '已终结的人工阶段2命令不可修改或回退'
                USING ERRCODE = '23514', CONSTRAINT = 'ck_geo_manual_phase2_commands_completed_immutable';
        END IF;

        IF NEW.attempt_count < OLD.attempt_count THEN
            RAISE EXCEPTION '人工阶段2命令尝试次数不可倒退'
                USING ERRCODE = '23514', CONSTRAINT = 'ck_geo_manual_phase2_commands_attempts';
        END IF;
    END IF;

    IF NEW.analysis_revision_id IS NOT NULL THEN
        SELECT run_id INTO analysis_run
        FROM geo_analysis_revisions
        WHERE id = NEW.analysis_revision_id;
        IF analysis_run IS DISTINCT FROM NEW.run_id THEN
            RAISE EXCEPTION '人工阶段2命令绑定的分析版本不属于同一运行'
                USING ERRCODE = '23514', CONSTRAINT = 'ck_geo_manual_phase2_commands_analysis_run';
        END IF;
    END IF;

    IF NEW.review_id IS NOT NULL THEN
        SELECT run_id INTO review_run
        FROM geo_run_reviews
        WHERE id = NEW.review_id;
        IF review_run IS DISTINCT FROM NEW.run_id THEN
            RAISE EXCEPTION '人工阶段2命令绑定的复核记录不属于同一运行'
                USING ERRCODE = '23514', CONSTRAINT = 'ck_geo_manual_phase2_commands_review_run';
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

CREATE TRIGGER geo_manual_phase2_command_guard
    BEFORE INSERT OR UPDATE OR DELETE ON geo_manual_phase2_commands
    FOR EACH ROW EXECUTE FUNCTION geo_guard_manual_phase2_command();

INSERT INTO geo_manual_phase2_commands (
    submission_identity_hash,
    run_id,
    inline_review_payload,
    phase2_status,
    analysis_revision_id,
    review_id,
    attempt_count,
    last_error_code,
    request_id,
    created_at,
    updated_at
)
SELECT
    s.identity_hash,
    s.run_id,
    NULL,
    CASE
        WHEN r.status IN ('COMPLETED', 'NEEDS_REVIEW', 'FAILED')
            AND r.current_analysis_revision_id IS NOT NULL
            THEN 'COMPLETED'
        WHEN r.status = 'COLLECTED'
            THEN 'PENDING'
        WHEN r.status IN ('FAILED', 'CANCELLED')
            THEN 'SUPERSEDED'
        ELSE 'FAILED_RETRYABLE'
    END,
    r.current_analysis_revision_id,
    (
        SELECT rv.id
        FROM geo_run_reviews rv
        WHERE rv.run_id = s.run_id
        ORDER BY rv.created_at DESC, rv.id DESC
        LIMIT 1
    ),
    CASE
        WHEN r.status IN ('COMPLETED', 'NEEDS_REVIEW', 'FAILED')
            AND r.current_analysis_revision_id IS NOT NULL
            THEN 1
        ELSE 0
    END,
    CASE
        WHEN r.status IN ('COMPLETED', 'NEEDS_REVIEW', 'FAILED')
            AND r.current_analysis_revision_id IS NOT NULL
            THEN NULL
        WHEN r.status = 'COLLECTED'
            THEN NULL
        WHEN r.status IN ('FAILED', 'CANCELLED')
            THEN 'LEGACY_TERMINAL_RUN'
        ELSE 'LEGACY_MANUAL_RECOVERY'
    END,
    'migration-0084-backfill',
    s.created_at,
    now()
FROM geo_manual_submissions s
JOIN geo_observation_runs r ON r.id = s.run_id
ON CONFLICT (submission_identity_hash) DO NOTHING;
