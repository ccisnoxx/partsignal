-- P1: 幂等升级已执行旧版 0084 的数据库，补齐 SUPERSEDED 约束、终态不可变触发器与历史 FAILED/CANCELLED 回填对账。

ALTER TABLE geo_manual_phase2_commands
    DROP CONSTRAINT IF EXISTS ck_geo_manual_phase2_commands_status;

ALTER TABLE geo_manual_phase2_commands
    ADD CONSTRAINT ck_geo_manual_phase2_commands_status CHECK (
        phase2_status IN ('PENDING', 'RUNNING', 'COMPLETED', 'FAILED_RETRYABLE', 'SUPERSEDED')
    );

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

DROP TRIGGER IF EXISTS geo_manual_phase2_command_guard ON geo_manual_phase2_commands;
CREATE TRIGGER geo_manual_phase2_command_guard
    BEFORE INSERT OR UPDATE OR DELETE ON geo_manual_phase2_commands
    FOR EACH ROW EXECUTE FUNCTION geo_guard_manual_phase2_command();

-- 对账旧版 0084 回填中仍停留在非终态但运行已带当前分析终结为 FAILED 的命令。
UPDATE geo_manual_phase2_commands AS c
SET
    phase2_status = 'COMPLETED',
    analysis_revision_id = COALESCE(c.analysis_revision_id, r.current_analysis_revision_id),
    review_id = COALESCE(
        c.review_id,
        (
            SELECT rv.id
            FROM geo_run_reviews rv
            WHERE rv.run_id = c.run_id
              AND rv.analysis_revision_id = COALESCE(
                  c.analysis_revision_id,
                  r.current_analysis_revision_id
              )
            ORDER BY rv.created_at DESC, rv.id DESC
            LIMIT 1
        )
    ),
    attempt_count = GREATEST(c.attempt_count, 1),
    last_error_code = NULL,
    updated_at = now()
FROM geo_observation_runs AS r
WHERE r.id = c.run_id
  AND c.phase2_status NOT IN ('COMPLETED', 'SUPERSEDED')
  AND r.status = 'FAILED'
  AND r.current_analysis_revision_id IS NOT NULL;

-- 对账旧版 0084 回填中无当前分析的终态 FAILED/CANCELLED 运行，收敛为 SUPERSEDED 以放行显式重分析。
UPDATE geo_manual_phase2_commands AS c
SET
    phase2_status = 'SUPERSEDED',
    last_error_code = CASE
        WHEN c.last_error_code IS NULL OR c.last_error_code = 'LEGACY_MANUAL_RECOVERY'
            THEN 'LEGACY_TERMINAL_RUN'
        ELSE c.last_error_code
    END,
    updated_at = now()
FROM geo_observation_runs AS r
WHERE r.id = c.run_id
  AND c.phase2_status NOT IN ('COMPLETED', 'SUPERSEDED')
  AND r.status IN ('FAILED', 'CANCELLED')
  AND r.current_analysis_revision_id IS NULL;
