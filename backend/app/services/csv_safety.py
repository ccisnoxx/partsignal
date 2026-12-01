"""跨模块共用的 CSV 公式注入防护工具。"""

from __future__ import annotations

import unicodedata
from datetime import UTC, datetime


def safe_cell(value: object) -> str:
    """只修改传输值；跳过 Unicode 空白/控制字符后检测公式前缀，保留完整原始文本。"""
    if value is None:
        return ""
    if isinstance(value, datetime):
        return value.astimezone(UTC).isoformat()
    text = str(value)
    control_prefix = False
    for char in text:
        control = unicodedata.category(char).startswith("C")
        if char.isspace() or control:
            control_prefix = control_prefix or control or char in "\t\r\n"
            continue
        if control_prefix or char in "=+-@":
            return "'" + text
        return text
    return "'" + text if control_prefix else text
