"""历史 GEO 观测动作投影与冻结写入口的单元测试。"""

from __future__ import annotations

from types import SimpleNamespace
from typing import cast

import pytest

from app.errors import AppError
from app.models.geo_files import GeoObservation
from app.models.identity import User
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
            db=cast(object, None),  # type: ignore[arg-type]
            payload=cast(object, None),  # type: ignore[arg-type]
            actor=_actor("ADMIN"),
            request_id="req-frozen-test",
        )
    assert exc_info.value.status_code == 410
    assert exc_info.value.code == "LEGACY_OBSERVATION_ENTRY_FROZEN"
