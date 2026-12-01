"""Slice 3B：Layer 1 确定性质量规则、工程数值提取与相似度算法单元测试。"""

from __future__ import annotations

from app.services.content_duplication import compute_content_similarity, split_markdown_paragraphs
from app.services.content_quality import (
    _extract_humanization_claims,
    _levenshtein_is_one,
    _parse_restriction_phrases,
    extract_technical_specs,
)
from app.services.product_facts import assert_product_references_complete
from app.services.technical_specs import compare_technical_specs


def test_extract_technical_specs_supports_ranges_and_units() -> None:
    specs = extract_technical_specs(
        "输入电压范围 4.5-36V，连续输出电流 3A，开关频率 500kHz，工作结温 125℃。"
    )
    assert ("4.5", "V") in specs
    assert ("36", "V") in specs
    assert ("3", "A") in specs
    assert ("500", "kHz") in specs
    assert ("125", "°C") in specs
    assert ("48", "V") not in specs


def test_levenshtein_and_restriction_phrase_parsing() -> None:
    assert _levenshtein_is_one("tps5430", "tps5431") is True
    assert _levenshtein_is_one("tps5430", "tps5430") is False
    assert _levenshtein_is_one("tps5430", "tps5499") is False
    phrases = _parse_restriction_phrases("禁止承诺免测试直接替换；严禁宣称车规级认证")
    assert "免测试直接替换" in phrases
    assert "车规级认证" in phrases


def test_humanization_claim_extraction_catches_new_percent_and_cert() -> None:
    src = _extract_humanization_claims("支持 5.5V-36V 输入，典型输出 3A。")
    humanized = _extract_humanization_claims(
        "支持 5.5V-36V 输入，典型输出 3A，效率高达 96%，已通过 AEC-Q100 认证。"
    )
    assert humanized - src == {"96%", "AEC-Q100"}


def test_similarity_and_paragraph_splitting() -> None:
    left = "国产降压芯片在工业 24V 电源场景中需要重点核对输入电压裕量、连续输出电流与封装热阻。"
    paraphrase = (
        "在工业 24V 电源场景选型国产降压芯片时，"
        "应重点核对输入电压裕量与封装热阻及连续输出电流。"
    )
    different = "本文介绍高速光耦隔离驱动器在逆变器门极驱动中的共模抑制比选型建议。"
    assert compute_content_similarity(left, paraphrase) >= 0.55
    assert compute_content_similarity(left, different) < 0.30
    paragraphs = split_markdown_paragraphs(
        "# 标题\n\n短段落\n\n"
        "这是一个超过二十四个字符的完整业务段落，用于验证段落拆分逻辑。\n\n"
        "```text\ncode\n```"
    )
    assert len(paragraphs) == 1
    assert "完整业务段落" in paragraphs[0]


def test_technical_spec_signed_numbers_si_units_and_parameter_swaps() -> None:
    # 1. 有符号负温与正温必须严格区分，避免 -40℃ 与 40℃ 漏检
    sign_cmp = compare_technical_specs("工作温度 -40℃。", "工作温度 40℃。")
    assert sign_cmp.unsupported_blocking == ["40°C"]

    range_sign_cmp = compare_technical_specs("工作温度 -40℃~85℃。", "工作温度 40℃~85℃。")
    assert range_sign_cmp.unsupported_blocking == ["40°C"]

    # 2. SI 单位等价（Decimal 精确换算）不得误报
    si_cmp = compare_technical_specs(
        "输出电压 3.3V，开关频率 500kHz，静态电流 1mA，上拉电阻 1kΩ，"
        "去耦电容 0.1uF，间距 2.54mm。",
        "输出电压 3300mV，开关频率 0.5MHz，静态电流 1000uA，上拉电阻 1000Ω，"
        "去耦电容 100nF，间距 100mil。",
    )
    assert si_cmp.unsupported_blocking == []
    assert si_cmp.context_mismatches == []
    assert si_cmp.review_warnings == []

    # 3. 输入/输出参数归属互换必须被识别并提示人工核对
    swap_cmp = compare_technical_specs(
        "输入 5V、输出 3.3V。",
        "输入 3.3V、输出 5V。",
    )
    assert swap_cmp.unsupported_blocking == []
    assert "输入电压 3.3V" in swap_cmp.context_mismatches
    assert "输出电压 5V" in swap_cmp.context_mismatches

    # 4. 位于已批准连续范围内的单点工作温度降级为人工核对警告，越界值仍为硬阻断
    in_range_cmp = compare_technical_specs(
        "工作温度 -40℃~85℃。",
        "常温 25℃ 下工作稳定。",
    )
    assert in_range_cmp.unsupported_blocking == []
    assert in_range_cmp.review_warnings == ["25°C"]

    out_range_cmp = compare_technical_specs(
        "工作温度 -40℃~85℃。",
        "支持 125℃ 高温运行。",
    )
    assert out_range_cmp.unsupported_blocking == ["125°C"]


def test_humanization_claims_respect_si_units_and_negative_signs() -> None:
    src = _extract_humanization_claims("输出 3.3V，最低工作温度 -40℃。")
    equiv = _extract_humanization_claims("输出 3300mV，最低工作温度 -40°C。")
    assert equiv - src == set()
    wrong_sign = _extract_humanization_claims("输出 3300mV，最低工作温度 40°C。")
    assert "40°C" in (wrong_sign - src)


def test_product_deletion_references_cover_all_metadata_fks() -> None:
    assert_product_references_complete()
