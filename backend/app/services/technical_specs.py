"""工程技术参数解析、有符号 Decimal 运算、SI 单位归一化与参数归属比对。"""

from __future__ import annotations

import re
from dataclasses import dataclass
from decimal import Decimal, InvalidOperation

_UNIT_SCALE: dict[str, tuple[str, Decimal]] = {
    "uV": ("V", Decimal("0.000001")),
    "mV": ("V", Decimal("0.001")),
    "V": ("V", Decimal("1")),
    "kV": ("V", Decimal("1000")),
    "nA": ("A", Decimal("0.000000001")),
    "uA": ("A", Decimal("0.000001")),
    "mA": ("A", Decimal("0.001")),
    "A": ("A", Decimal("1")),
    "uW": ("W", Decimal("0.000001")),
    "mW": ("W", Decimal("0.001")),
    "W": ("W", Decimal("1")),
    "kW": ("W", Decimal("1000")),
    "mΩ": ("Ω", Decimal("0.001")),
    "Ω": ("Ω", Decimal("1")),
    "kΩ": ("Ω", Decimal("1000")),
    "MΩ": ("Ω", Decimal("1000000")),
    "Hz": ("Hz", Decimal("1")),
    "kHz": ("Hz", Decimal("1000")),
    "MHz": ("Hz", Decimal("1000000")),
    "GHz": ("Hz", Decimal("1000000000")),
    "pF": ("F", Decimal("0.000000000001")),
    "nF": ("F", Decimal("0.000000001")),
    "uF": ("F", Decimal("0.000001")),
    "mF": ("F", Decimal("0.001")),
    "nH": ("H", Decimal("0.000000001")),
    "uH": ("H", Decimal("0.000001")),
    "mH": ("H", Decimal("0.001")),
    "H": ("H", Decimal("1")),
    "ns": ("s", Decimal("0.000000001")),
    "us": ("s", Decimal("0.000001")),
    "ms": ("s", Decimal("0.001")),
    "mm": ("mm", Decimal("1")),
    "mil": ("mm", Decimal("0.0254")),
    "°C": ("°C", Decimal("1")),
    "dB": ("dB", Decimal("1")),
    "ppm": ("ppm", Decimal("1")),
}

_UNIT_PATTERN = (
    r"uV|μV|µV|mV|kV|V|nA|mA|uA|μA|µA|A|uW|μW|µW|mW|kW|W|mΩ|kΩ|MΩ|Ω|"
    r"GHz|MHz|kHz|Hz|°C|℃|pF|nF|uF|μF|µF|mF|nH|uH|μH|µH|mH|H|mm|mil|ns|us|μs|µs|ms|dB|ppm"
)

_SIGNED_NUM = r"(?:[+\-−])?\d+(?:\.\d+)?"

# 范围表达式优先匹配，避免将 4.5-36V 中的连字符误判为 -36V 的负号；单位大小写严格区分。
_TECH_RANGE_RE = re.compile(
    rf"(?<![A-Za-z0-9.])(?P<low>{_SIGNED_NUM})\s*(?P<u1>{_UNIT_PATTERN})?"
    rf"\s*(?:[-~～至到]|\bto\b|\bTO\b)\s*"
    rf"(?P<high>{_SIGNED_NUM})\s*(?P<u2>{_UNIT_PATTERN})(?![A-Za-z0-9_])"
)

# 独立带符号或 ± 规格；若紧接在字母/数字/小数点后则不允许吃入连字符或符号。
_TECH_SINGLE_RE = re.compile(
    rf"(?<![A-Za-z0-9.])(?P<pm>±)?(?P<num>{_SIGNED_NUM})\s*(?P<unit>{_UNIT_PATTERN})(?![A-Za-z0-9_])"
)

# 上下文参数归属关键词（仅绑定局部子句，避免跨句误归属）。
_CLAUSE_BREAK_RE = re.compile(r"[,，;；。！？\n|、]")
_ROLE_PATTERNS: tuple[tuple[str, str, re.Pattern[str]], ...] = (
    (
        "INPUT_VOLTAGE",
        "输入电压",
        re.compile(
            r"(?:输入电压|输入范围|供电电压|电源电压|输入|V_?in|VCC|VDD|PVIN)",
            re.IGNORECASE,
        ),
    ),
    (
        "OUTPUT_VOLTAGE",
        "输出电压",
        re.compile(r"(?:输出电压|输出范围|输出|V_?out)", re.IGNORECASE),
    ),
    (
        "OFFSET_VOLTAGE",
        "失调电压",
        re.compile(r"(?:失调电压|输入失调|V_?os)", re.IGNORECASE),
    ),
    (
        "DROPOUT_VOLTAGE",
        "压差",
        re.compile(r"(?:压差|压降|V_?drop|V_?do)", re.IGNORECASE),
    ),
    (
        "BREAKDOWN_VOLTAGE",
        "耐压",
        re.compile(r"(?:耐压|击穿电压|反向电压|V_?ds|V_?br|V_?rrm)", re.IGNORECASE),
    ),
    (
        "QUIESCENT_CURRENT",
        "静态电流",
        re.compile(r"(?:静态电流|待机电流|关断电流|I_?q)", re.IGNORECASE),
    ),
    (
        "INPUT_CURRENT",
        "输入电流",
        re.compile(r"(?:输入电流|I_?in)", re.IGNORECASE),
    ),
    (
        "OUTPUT_CURRENT",
        "输出电流",
        re.compile(
            r"(?:输出电流|负载电流|峰值电流|连续电流|持续电流|驱动电流|I_?out)",
            re.IGNORECASE,
        ),
    ),
    (
        "SWITCHING_FREQ",
        "工作频率",
        re.compile(r"(?:开关频率|工作频率|时钟频率|带宽|增益带宽|f_?sw|GBW)", re.IGNORECASE),
    ),
    (
        "TEMPERATURE",
        "工作温度",
        re.compile(r"(?:工作温度|工作结温|结温|环境温度|存储温度|温区|T_?j|T_?a)", re.IGNORECASE),
    ),
    (
        "RDS_ON",
        "导通电阻",
        re.compile(r"(?:导通电阻|内阻|R_?ds)", re.IGNORECASE),
    ),
)

_ROLE_LABELS = {code: label for code, label, _ in _ROLE_PATTERNS}
_ROLE_DIMENSIONS: dict[str, str] = {
    "INPUT_VOLTAGE": "V",
    "OUTPUT_VOLTAGE": "V",
    "OFFSET_VOLTAGE": "V",
    "DROPOUT_VOLTAGE": "V",
    "BREAKDOWN_VOLTAGE": "V",
    "QUIESCENT_CURRENT": "A",
    "INPUT_CURRENT": "A",
    "OUTPUT_CURRENT": "A",
    "SWITCHING_FREQ": "Hz",
    "TEMPERATURE": "°C",
    "RDS_ON": "Ω",
}


@dataclass(frozen=True)
class CanonicalQuantity:
    dimension: str
    base_value: Decimal


@dataclass(frozen=True)
class CanonicalRange:
    dimension: str
    low: Decimal
    high: Decimal


@dataclass(frozen=True)
class TechnicalSpecOccurrence:
    display: str
    quantity: CanonicalQuantity
    role: str | None
    is_range_bound: bool
    range_value: CanonicalRange | None = None


@dataclass(frozen=True)
class TechnicalSpecComparison:
    unsupported_blocking: list[str]
    review_warnings: list[str]
    context_mismatches: list[str]


def normalize_unit(unit: str) -> str:
    return unit.replace("μ", "u").replace("µ", "u").replace("℃", "°C")


def parse_decimal(raw: str) -> Decimal | None:
    cleaned = raw.replace("−", "-").strip()
    try:
        value = Decimal(cleaned)
    except InvalidOperation:
        return None
    if not value.is_finite():
        return None
    return Decimal("0") if value == 0 else value


def format_decimal(value: Decimal) -> str:
    if value == 0:
        return "0"
    normalized = value.normalize()
    rendered = format(normalized, "f")
    if "." in rendered:
        rendered = rendered.rstrip("0").rstrip(".")
    return rendered


def to_canonical_quantity(raw_number: str, raw_unit: str) -> tuple[str, CanonicalQuantity] | None:
    dec = parse_decimal(raw_number)
    if dec is None:
        return None
    norm_unit = normalize_unit(raw_unit)
    spec = _UNIT_SCALE.get(norm_unit)
    if spec is None:
        return None
    dimension, factor = spec
    base_val = dec * factor
    if base_val == 0:
        base_val = Decimal("0")
    display = f"{format_decimal(dec)}{norm_unit}"
    return display, CanonicalQuantity(dimension=dimension, base_value=base_val)


def _infer_role(text: str, start: int, prev_end: int, dimension: str) -> str | None:
    window_start = max(prev_end, start - 28)
    prefix = text[window_start:start]
    breaks = list(_CLAUSE_BREAK_RE.finditer(prefix))
    if breaks:
        prefix = prefix[breaks[-1].end() :]
    best_role: str | None = None
    best_pos = -1
    for role_code, _, pattern in _ROLE_PATTERNS:
        if _ROLE_DIMENSIONS.get(role_code) != dimension:
            continue
        for match in pattern.finditer(prefix):
            if match.end() >= best_pos:
                best_pos = match.end()
                best_role = role_code
    return best_role


def extract_technical_spec_occurrences(text: str) -> list[TechnicalSpecOccurrence]:
    """提取带符号、SI 归一化与局部参数归属的工程规格事件。"""
    occurrences: list[TechnicalSpecOccurrence] = []
    consumed_spans: list[tuple[int, int]] = []
    matches_by_pos: list[tuple[int, int, str, re.Match[str]]] = []

    for match in _TECH_RANGE_RE.finditer(text):
        u1_raw = match.group("u1")
        u2_raw = match.group("u2")
        # 两侧都带单位时，必须属于同一物理量纲才视作合法范围。
        if u1_raw is not None:
            s1 = _UNIT_SCALE.get(normalize_unit(u1_raw))
            s2 = _UNIT_SCALE.get(normalize_unit(u2_raw))
            if s1 is None or s2 is None or s1[0] != s2[0]:
                continue
        consumed_spans.append((match.start(), match.end()))
        matches_by_pos.append((match.start(), match.end(), "range", match))

    def _overlaps(start: int, end: int) -> bool:
        return any(not (end <= s or start >= e) for s, e in consumed_spans)

    for match in _TECH_SINGLE_RE.finditer(text):
        if _overlaps(match.start(), match.end()):
            continue
        matches_by_pos.append((match.start(), match.end(), "single", match))

    matches_by_pos.sort(key=lambda item: item[0])
    prev_end = 0
    for start, end, kind, match in matches_by_pos:
        if kind == "range":
            u2_raw = match.group("u2")
            u1_raw = match.group("u1") or u2_raw
            low_parsed = to_canonical_quantity(match.group("low"), u1_raw)
            high_parsed = to_canonical_quantity(match.group("high"), u2_raw)
            if low_parsed is None or high_parsed is None:
                prev_end = end
                continue
            low_disp, low_qty = low_parsed
            high_disp, high_qty = high_parsed
            dim = low_qty.dimension
            lo, hi = (
                (low_qty.base_value, high_qty.base_value)
                if low_qty.base_value <= high_qty.base_value
                else (high_qty.base_value, low_qty.base_value)
            )
            rng = CanonicalRange(dimension=dim, low=lo, high=hi)
            role = _infer_role(text, start, prev_end, dim)
            occurrences.append(
                TechnicalSpecOccurrence(
                    display=low_disp,
                    quantity=low_qty,
                    role=role,
                    is_range_bound=True,
                    range_value=rng,
                )
            )
            occurrences.append(
                TechnicalSpecOccurrence(
                    display=high_disp,
                    quantity=high_qty,
                    role=role,
                    is_range_bound=True,
                    range_value=rng,
                )
            )
        else:
            parsed = to_canonical_quantity(match.group("num"), match.group("unit"))
            if parsed is None:
                prev_end = end
                continue
            disp, qty = parsed
            role = _infer_role(text, start, prev_end, qty.dimension)
            if match.group("pm"):
                abs_val = abs(qty.base_value)
                pos_qty = CanonicalQuantity(qty.dimension, abs_val)
                neg_val = -abs_val if abs_val != 0 else Decimal("0")
                neg_qty = CanonicalQuantity(qty.dimension, neg_val)
                rng = CanonicalRange(qty.dimension, neg_qty.base_value, pos_qty.base_value)
                occurrences.append(
                    TechnicalSpecOccurrence(
                        display=f"+{disp.lstrip('+-')}",
                        quantity=pos_qty,
                        role=role,
                        is_range_bound=True,
                        range_value=rng,
                    )
                )
                occurrences.append(
                    TechnicalSpecOccurrence(
                        display=f"-{disp.lstrip('+-')}",
                        quantity=neg_qty,
                        role=role,
                        is_range_bound=True,
                        range_value=rng,
                    )
                )
            else:
                occurrences.append(
                    TechnicalSpecOccurrence(
                        display=disp,
                        quantity=qty,
                        role=role,
                        is_range_bound=False,
                    )
                )
        prev_end = end
    return occurrences


def extract_technical_specs(text: str) -> set[tuple[str, str]]:
    """兼容旧接口：返回带符号的 `(规范数值字符串, 规范单位)` 集合。"""
    specs: set[tuple[str, str]] = set()
    for occ in extract_technical_spec_occurrences(text):
        match = re.match(r"^([+-]?\d+(?:\.\d+)?)(.+)$", occ.display)
        if match is not None:
            num_str = match.group(1).lstrip("+")
            specs.add((num_str, match.group(2)))
    return specs


def canonical_spec_keys(text: str) -> set[str]:
    """返回 SI 归一化后的规范数值键，供自然化防新增声明校验使用。"""
    return {
        f"{format_decimal(occ.quantity.base_value)}{occ.quantity.dimension}"
        for occ in extract_technical_spec_occurrences(text)
    }


def _inside_any_range(qty: CanonicalQuantity, ranges: list[CanonicalRange]) -> bool:
    return any(
        rng.dimension == qty.dimension and rng.low < qty.base_value < rng.high
        for rng in ranges
    )


def compare_technical_specs(fact_text: str, draft_text: str) -> TechnicalSpecComparison:
    """对比已批准事实与草稿的工程参数：区分确定性不符、范围派生人工核对与参数归属错位。"""
    fact_occs = extract_technical_spec_occurrences(fact_text)
    draft_occs = extract_technical_spec_occurrences(draft_text)

    fact_quantities = {occ.quantity for occ in fact_occs}
    fact_ranges = [occ.range_value for occ in fact_occs if occ.range_value is not None]
    fact_by_role: dict[str, set[CanonicalQuantity]] = {}
    fact_ranges_by_role: dict[str, list[CanonicalRange]] = {}
    for occ in fact_occs:
        if occ.role is not None:
            fact_by_role.setdefault(occ.role, set()).add(occ.quantity)
            if occ.range_value is not None:
                fact_ranges_by_role.setdefault(occ.role, []).append(occ.range_value)

    unsupported_blocking: list[str] = []
    review_warnings: list[str] = []
    context_mismatches: list[str] = []

    for occ in draft_occs:
        if occ.quantity not in fact_quantities:
            # 范围上下界本身不匹配事实边界时属于确定性越界/符号错位；
            # 仅当单个工作点严格落于已批准连续范围内时降级为人工核对警告，避免伪硬门禁。
            if not occ.is_range_bound and _inside_any_range(occ.quantity, fact_ranges):
                if occ.display not in review_warnings:
                    review_warnings.append(occ.display)
            else:
                if occ.display not in unsupported_blocking:
                    unsupported_blocking.append(occ.display)
            continue

        # 数值在 SI 归一化后存在于事实中，继续检查明确的参数归属是否发生错位（如输入/输出互换）。
        if occ.role is not None and occ.role in fact_by_role:
            allowed_for_role = fact_by_role[occ.role]
            role_ranges = fact_ranges_by_role.get(occ.role, [])
            if occ.quantity not in allowed_for_role and not (
                not occ.is_range_bound and _inside_any_range(occ.quantity, role_ranges)
            ):
                role_label = _ROLE_LABELS.get(occ.role, occ.role)
                tag = f"{role_label} {occ.display}"
                if tag not in context_mismatches:
                    context_mismatches.append(tag)

    return TechnicalSpecComparison(
        unsupported_blocking=sorted(unsupported_blocking),
        review_warnings=sorted(review_warnings),
        context_mismatches=sorted(context_mismatches),
    )
