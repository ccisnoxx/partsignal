-- 0088_geo_plan_cohort_revisions.sql
-- 记录 GEO 监测计划队列的不可变版本历史，使历史时间窗口的实时看板按期末有效核心队列统计。

CREATE TABLE geo_monitoring_plan_revisions (
    id UUID PRIMARY KEY,
    plan_id UUID NOT NULL,
    plan_revision INTEGER NOT NULL,
    name VARCHAR(200) NOT NULL,
    plan_role VARCHAR(24) NOT NULL,
    status VARCHAR(16) NOT NULL,
    product_ids UUID[] NOT NULL DEFAULT '{}'::uuid[],
    natural_prompt_variant_ids UUID[] NOT NULL DEFAULT '{}'::uuid[],
    effective_from TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT ck_geo_plan_revisions_plan_revision CHECK (plan_revision >= 0),
    CONSTRAINT ck_geo_plan_revisions_role CHECK (plan_role IN ('CORE_BASELINE', 'STANDARD')),
    CONSTRAINT ck_geo_plan_revisions_status
        CHECK (status IN ('DISABLED', 'ACTIVE', 'PAUSED', 'ARCHIVED', 'DELETED'))
);

CREATE INDEX ix_geo_plan_revisions_plan_effective
    ON geo_monitoring_plan_revisions (plan_id, effective_from DESC, plan_revision DESC, id DESC);

CREATE INDEX ix_geo_plan_revisions_effective_role
    ON geo_monitoring_plan_revisions (effective_from DESC, plan_role, status);

CREATE OR REPLACE FUNCTION partsignal_guard_geo_plan_revisions_immutable()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    RAISE EXCEPTION 'geo_monitoring_plan_revisions records are immutable'
        USING ERRCODE = '23514';
END;
$$;

CREATE TRIGGER trg_geo_plan_revisions_immutable
    BEFORE UPDATE OR DELETE ON geo_monitoring_plan_revisions
    FOR EACH ROW
    EXECUTE FUNCTION partsignal_guard_geo_plan_revisions_immutable();

-- 回填存量监测计划基线版本，避免升级后历史窗口丢失已有核心计划口径。
INSERT INTO geo_monitoring_plan_revisions (
    id,
    plan_id,
    plan_revision,
    name,
    plan_role,
    status,
    product_ids,
    natural_prompt_variant_ids,
    effective_from
)
SELECT
    gen_random_uuid(),
    p.id,
    p.revision,
    p.name,
    p.plan_role,
    p.status,
    COALESCE(
        (
            SELECT ARRAY(
                SELECT DISTINCT s.product_id
                FROM geo_monitoring_plan_subjects ps
                JOIN geo_subjects s ON s.id = ps.subject_id
                WHERE ps.plan_id = p.id
                  AND s.subject_type = 'OWN_PRODUCT'
                  AND s.product_id IS NOT NULL
                ORDER BY s.product_id
            )
        ),
        '{}'::uuid[]
    ),
    COALESCE(
        (
            SELECT ARRAY(
                SELECT DISTINCT pp.prompt_variant_id
                FROM geo_monitoring_plan_prompts pp
                JOIN geo_prompt_variants pv ON pv.id = pp.prompt_variant_id
                WHERE pp.plan_id = p.id
                  AND pv.prompt_category = 'NATURAL_DEMAND'
                ORDER BY pp.prompt_variant_id
            )
        ),
        '{}'::uuid[]
    ),
    LEAST(p.created_at, p.updated_at)
FROM geo_monitoring_plans p;
