-- 0087_auth_login_attempts.sql
-- 登录失败安全审计与多 worker 共享滑窗限流状态（PostgreSQL 唯一事实来源）。

CREATE TABLE auth_login_attempts (
    id UUID PRIMARY KEY,
    occurred_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    client_ip VARCHAR(64) NOT NULL,
    username_normalized VARCHAR(100) NOT NULL,
    user_id UUID NULL REFERENCES users(id) ON DELETE SET NULL,
    outcome VARCHAR(16) NOT NULL,
    failure_reason VARCHAR(64) NULL,
    request_id VARCHAR(100) NOT NULL,
    CONSTRAINT ck_auth_login_attempts_outcome
        CHECK (outcome IN ('SUCCESS', 'FAILED', 'RATE_LIMITED')),
    CONSTRAINT ck_auth_login_attempts_reason
        CHECK (
            (outcome = 'SUCCESS' AND failure_reason IS NULL)
            OR (
                outcome = 'FAILED'
                AND failure_reason IN ('USER_NOT_FOUND', 'ACCOUNT_DISABLED', 'INVALID_PASSWORD')
            )
            OR (
                outcome = 'RATE_LIMITED'
                AND failure_reason IN ('PAIR_RATE_LIMITED', 'IP_RATE_LIMITED', 'USER_RATE_LIMITED')
            )
        ),
    CONSTRAINT ck_auth_login_attempts_client_ip
        CHECK (length(btrim(client_ip)) BETWEEN 1 AND 64),
    CONSTRAINT ck_auth_login_attempts_username
        CHECK (length(btrim(username_normalized)) BETWEEN 1 AND 100),
    CONSTRAINT ck_auth_login_attempts_request_id
        CHECK (length(btrim(request_id)) BETWEEN 1 AND 100)
);

CREATE INDEX ix_auth_login_attempts_ip_user_time
    ON auth_login_attempts (client_ip, username_normalized, occurred_at DESC);

CREATE INDEX ix_auth_login_attempts_ip_time
    ON auth_login_attempts (client_ip, occurred_at DESC);

CREATE INDEX ix_auth_login_attempts_user_time
    ON auth_login_attempts (username_normalized, occurred_at DESC);

CREATE OR REPLACE FUNCTION partsignal_guard_auth_login_attempt_update()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    -- 允许删除用户时由 ON DELETE SET NULL 仅将 user_id 置空，其余字段不可修改。
    IF NEW.id = OLD.id
        AND NEW.occurred_at = OLD.occurred_at
        AND NEW.client_ip = OLD.client_ip
        AND NEW.username_normalized = OLD.username_normalized
        AND NEW.outcome = OLD.outcome
        AND NEW.failure_reason IS NOT DISTINCT FROM OLD.failure_reason
        AND NEW.request_id = OLD.request_id
        AND OLD.user_id IS NOT NULL
        AND NEW.user_id IS NULL
    THEN
        RETURN NEW;
    END IF;
    RAISE EXCEPTION 'auth_login_attempts records are immutable'
        USING ERRCODE = '23514';
END;
$$;

CREATE TRIGGER trg_auth_login_attempts_immutable_update
    BEFORE UPDATE ON auth_login_attempts
    FOR EACH ROW
    EXECUTE FUNCTION partsignal_guard_auth_login_attempt_update();
