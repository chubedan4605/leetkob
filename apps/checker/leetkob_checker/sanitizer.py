from __future__ import annotations

import re
import tree_sitter_cpp as tscpp
from tree_sitter import Language, Parser, Node

CPP_LANGUAGE = Language(tscpp.language())

# Matches common Vietnamese student IDs (7-10 digits) inside string literals if present
_STUDENT_ID_RE = re.compile(r"\b2\d{6,9}\b")


def _collect_comment_ranges(node: Node, out: list[tuple[int, int]]) -> None:
    if node.type == "comment":
        out.append((node.start_byte, node.end_byte))
        return
    for child in node.children:
        _collect_comment_ranges(child, out)


def sanitize_cpp_preserving_lines(source_code: str) -> tuple[str, list[str]]:
    """
    Strips all C++ comments (`//` and `/* ... */`) and masks PII while strictly preserving
    every newline `\\n` so 1-based line numbers remain 100% identical to original student code!

    Theo FAQ-06 & Proposal 2.2:
    - Mô hình chỉ nhận đề, ràng buộc và code đã bỏ comment, tên, MSSV.
    - Giữ ánh xạ 1:1 về dòng gốc để bằng chứng luôn khớp chính xác.
    """
    original_lines = source_code.splitlines()
    raw_bytes = bytearray(source_code.encode("utf-8"))

    parser = Parser(CPP_LANGUAGE)
    tree = parser.parse(bytes(raw_bytes))

    comment_ranges: list[tuple[int, int]] = []
    _collect_comment_ranges(tree.root_node, comment_ranges)

    # Replace non-newline bytes inside comments with spaces so byte offsets & line numbers stay intact
    for start, end in comment_ranges:
        for idx in range(start, end):
            if raw_bytes[idx] not in (ord("\n"), ord("\r")):
                raw_bytes[idx] = ord(" ")

    sanitized = raw_bytes.decode("utf-8")
    sanitized = _STUDENT_ID_RE.sub("[REDACTED_ID]", sanitized)
    return sanitized, original_lines


def format_numbered_code_for_prompt(sanitized_code: str) -> str:
    """Formats sanitized code with explicit 1-based line prefixes inside untrusted data tags."""
    numbered = [
        f"L{idx:04d}: {line}"
        for idx, line in enumerate(sanitized_code.splitlines(), start=1)
    ]
    return "<student_code>\n" + "\n".join(numbered) + "\n</student_code>"
