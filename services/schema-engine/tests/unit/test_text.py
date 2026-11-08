"""Text helpers that pin JavaScript semantics in Python (research R6, FR-032).

Expected lowercase values were taken from Node.js 24 (`String.prototype.toLowerCase`).
"""

import pytest

from schema_engine.validation.text import ascii_trim, code_unit_key, lower, utf8_len


def _s(*code_points: int) -> str:
    """Builds a string from code points, keeping this file ASCII-only."""
    return "".join(chr(c) for c in code_points)


class TestAsciiTrim:
    @pytest.mark.parametrize(
        ("raw", "trimmed"),
        [
            ("  name  ", "name"),
            ("\t\n\rname\r\n\t", "name"),
            ("na me", "na me"),
            ("", ""),
            (" \t\n\r", ""),
        ],
    )
    def test_removes_only_space_tab_lf_cr(self, raw: str, trimmed: str) -> None:
        assert ascii_trim(raw) == trimmed

    @pytest.mark.parametrize(
        "kept",
        [chr(c) for c in (0xFEFF, 0x85, 0x1C, 0x1D, 0x1E, 0x1F, 0xA0, 0x2003, 0x0B, 0x0C)],
    )
    def test_keeps_other_whitespace_that_str_strip_would_remove(self, kept: str) -> None:
        # str.strip() and JavaScript's trim() disagree on these; the catalogue trims ASCII only.
        assert ascii_trim(f"{kept}x{kept}") == f"{kept}x{kept}"


class TestCodeUnitKey:
    def test_orders_by_utf16_code_units_not_code_points(self) -> None:
        astral = "\U0001f600"  # surrogate pair D83D DE00
        bmp_high = chr(0xFFFF)
        # Python's default order is by code point: U+FFFF < U+1F600.
        assert sorted([astral, bmp_high]) == [bmp_high, astral]
        # JavaScript compares code units: 0xD83D < 0xFFFF, so the astral character sorts first.
        assert sorted([bmp_high, astral], key=code_unit_key) == [astral, bmp_high]

    def test_matches_plain_order_for_ascii_and_prefixes(self) -> None:
        words = ["fk_b", "fk_a", "idx_a", "pk_a", "uq_a", "fk", "Fk_a"]
        assert sorted(words, key=code_unit_key) == sorted(words)


class TestUtf8Len:
    @pytest.mark.parametrize(
        ("text", "length"),
        [("", 0), ("abc", 3), (chr(0xE9), 2), (chr(0x20AC), 3), (chr(0x1F600), 4)],
    )
    def test_counts_utf8_bytes(self, text: str, length: int) -> None:
        assert utf8_len(text) == length


class TestLower:
    @pytest.mark.parametrize(
        ("text", "expected"),
        [
            ("ABC", "abc"),
            (_s(0x3A3, 0x391, 0x3A3), _s(0x3C3, 0x3B1, 0x3C2)),  # final sigma
            (_s(0x391, 0x3A3, 0x20, 0x392), _s(0x3B1, 0x3C2, 0x20, 0x3B2)),  # final before space
            (_s(0x3A3), _s(0x3C3)),  # a lone capital sigma is not final
            (_s(0x130), _s(0x69, 0x307)),  # I with dot above: two code points
            (_s(0x1E9E), _s(0xDF)),  # capital sharp s
            (_s(0x1C5), _s(0x1C6)),  # title-case digraph
        ],
    )
    def test_matches_javascript_to_lower_case(self, text: str, expected: str) -> None:
        assert lower(text) == expected
