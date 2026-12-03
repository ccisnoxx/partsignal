"""历史 GEO 观测动作投影与冻结写入口的单元测试。"""

from __future__ import annotations

import uuid
from types import SimpleNamespace
from typing import cast

import pytest
from fastapi.testclient import TestClient

from app.deps import get_current_session
from app.errors import AppError
from app.main import app
from app.models.geo_files import GeoObservation
from app.models.identity import User
from app.security import hash_token
from app.services.geo_observation import _geo_observation_actions, create_geo_observation


def _obs(kind: str = "MANUAL_ARTICLE_SEARCH") -> GeoObservation:
    return cast(GeoObservation, SimpleNamespace(observation_kind=kind))


def _actor(account_type: str) -> User:
    return cast(User, SimpleNamespace(account_type=account_type))


def test_geo_observation_actions_never_projects_frozen_correct_action() -> None:
    """历史人工观测已停止新增与追加更正，仅管理员链尾保留 DELETE 动作。"""
    assert _geo_observation_actions(_obs(), actor=_actor("ADMIN"), is_current=True) == ["DELETE"]
    assert _geo_observation_actions(_obs(), actor=_actor("ENGINEER"), is_current=True) == []
    assert _geo_observation_actions(_obs(), actor=_actor("VIEWER"), is_current=True) == []
    assert _geo_observation_actions(_obs(), actor=_actor("ADMIN"), is_current=False) == []
    assert (
        _geo_observation_actions(
            _obs("LEGACY_MODEL_RESULT"), actor=_actor("ADMIN"), is_current=True
        )
        == []
    )


def test_create_geo_observation_is_frozen_with_410() -> None:
    """旧版新建与追加更正入口无条件返回 HTTP 410 LEGACY_OBSERVATION_ENTRY_FROZEN。"""
    with pytest.raises(AppError) as exc_info:
        create_geo_observation(
            actor=_actor("ADMIN"),
            request_id="req-frozen-test",
        )
    assert exc_info.value.status_code == 410
    assert exc_info.value.code == "LEGACY_OBSERVATION_ENTRY_FROZEN"


@pytest.mark.parametrize(
    ("account_type", "expected_status"),
    [("ADMIN", 410), ("ENGINEER", 410), ("VIEWER", 403)],
)
def test_legacy_observation_write_and_correction_routes_are_frozen_and_hidden(
    account_type: str,
    expected_status: int,
) -> None:
    """旧 POST 保持 410 墓碑（VIEWER 仍 403），correction-context 下线且不暴露于 OpenAPI。"""
    csrf = "frozen-legacy-csrf-token-32-chars"
    overrides = dict(app.dependency_overrides)
    app.dependency_overrides[get_current_session] = lambda: SimpleNamespace(
        user=SimpleNamespace(id=uuid.uuid4(), account_type=account_type),
        csrf_hash=hash_token(csrf),
    )
    try:
        client = TestClient(app)
        post_response = client.post(
            "/api/v1/geo-observations",
            json={},
            headers={"X-CSRF-Token": csrf},
        )
        assert post_response.status_code == expected_status
        if expected_status == 410:
            assert post_response.json()["error"]["code"] == "LEGACY_OBSERVATION_ENTRY_FROZEN"

        correction_context_response = client.get(
            f"/api/v1/geo-observations/{uuid.uuid4()}/correction-context"
        )
        assert correction_context_response.status_code == 404
    finally:
        app.dependency_overrides.clear()
        app.dependency_overrides.update(overrides)

    runtime_paths = app.openapi()["paths"]
    assert "post" not in runtime_paths["/api/v1/geo-observations"]
    assert "/api/v1/geo-observations/{observation_id}/correction-context" not in runtime_paths
