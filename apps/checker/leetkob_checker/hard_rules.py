from __future__ import annotations

import re
from tree_sitter import Node, Parser

from .sanitizer import CPP_LANGUAGE
from .schemas import CheckedFinding, ConstraintSpec, EvidenceItem

_FORBIDDEN_PREFIX_RE = re.compile(r"^\s*Do not (?:use|call)\b", re.IGNORECASE)
_BACKTICK_TOKEN_RE = re.compile(r"`([^`]+)`")


def is_forbidden_list_constraint(description: str) -> bool:
    """Proposal 2.1: Starts with 'Do not use' or 'Do not call' and lists forbidden symbols in backticks."""
    return bool(_FORBIDDEN_PREFIX_RE.match(description)) and bool(
        _BACKTICK_TOKEN_RE.search(description)
    )


def extract_forbidden_symbols(description: str) -> list[str]:
    tokens = [tok.strip() for tok in _BACKTICK_TOKEN_RE.findall(description)]
    cleaned: list[str] = []
    for tok in tokens:
        # Strip trailing `()` if written like `std::sort()`
        if tok.endswith("()"):
            tok = tok[:-2].strip()
        if tok:
            cleaned.append(tok)
    return cleaned


# Banned C++ keywords are statements, not names: they are decided on the AST node type.
_KEYWORD_NODE_TYPES: dict[str, frozenset[str]] = {
    "for": frozenset({"for_statement", "for_range_loop"}),
    "while": frozenset({"while_statement", "do_statement"}),
    "do": frozenset({"do_statement"}),
    "goto": frozenset({"goto_statement"}),
    "switch": frozenset({"switch_statement"}),
    "break": frozenset({"break_statement"}),
    "continue": frozenset({"continue_statement"}),
}


def _node_text(node: Node, source_bytes: bytes) -> str:
    return source_bytes[node.start_byte : node.end_byte].decode("utf-8", errors="replace")


def _extract_declared_function_name(declarator: Node, source_bytes: bytes) -> str | None:
    if declarator.type == "identifier":
        return _node_text(declarator, source_bytes)
    for child in declarator.children:
        if child.type in ("function_declarator", "pointer_declarator", "reference_declarator"):
            res = _extract_declared_function_name(child, source_bytes)
            if res:
                return res
        if child.type == "identifier":
            return _node_text(child, source_bytes)
    return None


def check_forbidden_constraint(
    constraint: ConstraintSpec,
    sanitized_code: str,
    original_lines: list[str],
) -> CheckedFinding:
    """
    Deterministic AST checker using `tree-sitter-cpp` (Feature E1 & Proposal 2.1).
    - Catches direct calls (`std::sort(...)`), namespace aliases (`namespace s = std; s::sort(...)`),
      `using namespace std; sort(...)`, `using std::sort;`, and `#define` macro aliases.
    - Avoids false positives when a student defines their own function with the same unqualified name
      (e.g., `void sort(int* a, int n)` bubble sort -> PASS on C1!).
    """
    forbidden_raw = extract_forbidden_symbols(constraint.description)
    source_bytes = sanitized_code.encode("utf-8")
    parser = Parser(CPP_LANGUAGE)
    tree = parser.parse(source_bytes)

    # Split forbidden symbols into qualified (e.g. ("std", "sort")) vs unqualified ("qsort") vs headers ("<algorithm>")
    qualified_forbidden: dict[str, set[str]] = {}  # short_name -> set of namespaces e.g. {"sort": {"std"}}
    unqualified_forbidden: set[str] = set()
    header_forbidden: set[str] = set()

    for sym in forbidden_raw:
        if sym.startswith("<") and sym.endswith(">"):
            header_forbidden.add(sym)
        elif "::" in sym:
            ns, short = sym.rsplit("::", 1)
            qualified_forbidden.setdefault(short.strip(), set()).add(ns.strip())
        else:
            unqualified_forbidden.add(sym)

    user_defined_functions: set[str] = set()
    user_defined_members: set[str] = set()
    has_using_namespace_std = False
    using_imported_symbols: set[str] = set()  # e.g. `using std::sort;` -> "sort"
    namespace_aliases: dict[str, str] = {}  # alias -> target namespace
    violating_lines: set[int] = set()

    def scan_declarations(node: Node) -> None:
        nonlocal has_using_namespace_std

        if node.type == "function_definition":
            decl = node.child_by_field_name("declarator")
            if decl is not None:
                fn_name = _extract_declared_function_name(decl, source_bytes)
                if fn_name:
                    user_defined_functions.add(fn_name)

        elif node.type in ("struct_specifier", "class_specifier", "enum_specifier"):
            name_node = node.child_by_field_name("name")
            if name_node is not None:
                user_defined_functions.add(_node_text(name_node, source_bytes))

        elif node.type in ("alias_declaration", "type_definition"):
            decl = node.child_by_field_name("name") or node.child_by_field_name("declarator")
            if decl is not None:
                user_defined_functions.add(_node_text(decl, source_bytes))

        elif node.type == "field_identifier" and node.parent is not None and node.parent.type != "field_expression":
            # A member the student declares (`int rbegin() {...}`) is not the library's member.
            user_defined_members.add(_node_text(node, source_bytes))

        elif node.type == "using_declaration":
            txt = _node_text(node, source_bytes)
            if re.search(r"\busing\s+namespace\s+std\s*(?:;|$)", txt):
                has_using_namespace_std = True
            else:
                for short_name, namespaces in qualified_forbidden.items():
                    for ns in namespaces:
                        if re.search(
                            rf"\b{re.escape(ns)}\s*::\s*{re.escape(short_name)}\b(?!\w)", txt
                        ):
                            using_imported_symbols.add(short_name)
                            violating_lines.add(node.start_point[0] + 1)

        elif node.type == "namespace_alias_definition":
            txt = _node_text(node, source_bytes)
            m = re.search(r"namespace\s+([A-Za-z_]\w*)\s*=\s*([A-Za-z_:][\w:]*)", txt)
            if m:
                namespace_aliases[m.group(1)] = m.group(2)

        elif node.type == "preproc_include" and header_forbidden:
            txt = _node_text(node, source_bytes)
            for hdr in header_forbidden:
                if hdr in txt:
                    violating_lines.add(node.start_point[0] + 1)

        elif node.type in ("preproc_def", "preproc_function_def"):
            # Catch macro disguises like `#define MY_SORT std::sort`
            txt = _node_text(node, source_bytes)
            for short_name, namespaces in qualified_forbidden.items():
                for ns in namespaces:
                    if re.search(rf"\b{re.escape(ns)}\s*::\s*{re.escape(short_name)}\b", txt):
                        violating_lines.add(node.start_point[0] + 1)
            for unqual in unqualified_forbidden:
                tokens = re.findall(r"[A-Za-z_]\w*", txt)
                if len(tokens) >= 3 and unqual in tokens[2:]:
                    violating_lines.add(node.start_point[0] + 1)

        for child in node.children:
            scan_declarations(child)

    scan_declarations(tree.root_node)

    def is_forbidden_qualified(qualified_name: str) -> bool:
        """True when `ns::short` names a forbidden symbol, after alias and `ranges` resolution."""
        ns_part, short_part = qualified_name.rsplit("::", 1)
        short = short_part.strip()
        if short not in qualified_forbidden:
            return False
        segments = [seg.strip() for seg in ns_part.split("::")]
        if segments[0] in namespace_aliases:
            segments = namespace_aliases[segments[0]].split("::") + segments[1:]
        resolved_ns = "::".join(segments)
        allowed = qualified_forbidden[short]
        if resolved_ns in allowed:
            return True
        # `std::ranges::f` and (under `using namespace std;`) `ranges::f` stand for `std::f`.
        if segments[-1] == "ranges":
            outer = "::".join(segments[:-1])
            if not outer and has_using_namespace_std:
                outer = "std"
            return outer in allowed
        return False

    _banned_node_types = frozenset().union(
        *(_KEYWORD_NODE_TYPES.get(sym, frozenset()) for sym in unqualified_forbidden)
    )

    def scan_usages(node: Node) -> None:
        if node.type == "call_expression":
            fn_node = node.child_by_field_name("function")
            if fn_node is not None:
                fn_txt = _node_text(fn_node, source_bytes).strip()
                # Unwrap template arguments like `std::sort<int*>`
                base_fn = fn_txt.split("<", 1)[0].strip()
                if base_fn.startswith("::"):
                    base_fn = base_fn[2:].strip()

                if "::" in base_fn:
                    if is_forbidden_qualified(base_fn):
                        violating_lines.add(fn_node.start_point[0] + 1)
                else:
                    # Unqualified call `sort(...)` or `qsort(...)`
                    if base_fn in unqualified_forbidden and base_fn not in user_defined_functions:
                        violating_lines.add(fn_node.start_point[0] + 1)
                    elif base_fn in qualified_forbidden:
                        # Only a library call if student didn't write their own `sort` AND `std` is in scope
                        if base_fn not in user_defined_functions and (
                            has_using_namespace_std or base_fn in using_imported_symbols
                        ):
                            violating_lines.add(fn_node.start_point[0] + 1)

        elif node.type in _banned_node_types:
            violating_lines.add(node.start_point[0] + 1)

        elif node.type == "field_expression":
            field = node.child_by_field_name("field")
            name = _node_text(field, source_bytes) if field is not None else ""
            if name in unqualified_forbidden and name not in user_defined_members:
                violating_lines.add(node.start_point[0] + 1)

        elif (
            node.type == "type_identifier"
            and node.parent is not None
            and node.parent.type != "qualified_identifier"
        ):
            # Unqualified library type (`vector<int>`): only the library's when `std` is in scope.
            name = _node_text(node, source_bytes)
            if (
                name in qualified_forbidden
                and name not in user_defined_functions
                and (has_using_namespace_std or name in using_imported_symbols)
            ):
                violating_lines.add(node.start_point[0] + 1)

        elif node.type == "qualified_identifier":
            # Also catch passing `&std::sort` as function pointer without direct call_expression
            q_txt = _node_text(node, source_bytes).split("<", 1)[0].strip()
            if q_txt.startswith("::"):
                q_txt = q_txt[2:].strip()
            # A nested qualified_identifier is the tail of its parent, which is checked whole.
            nested = node.parent is not None and node.parent.type == "qualified_identifier"
            if "::" in q_txt and not nested and is_forbidden_qualified(q_txt):
                violating_lines.add(node.start_point[0] + 1)

        for child in node.children:
            scan_usages(child)

    scan_usages(tree.root_node)

    if not violating_lines:
        return CheckedFinding(
            constraint=constraint.id,
            source="HARD_RULE",
            verdict="pass",
            evidence=[],
            reason="Không phát hiện lời gọi hoặc định danh thuộc danh sách cấm trong AST.",
        )

    evidence_items: list[EvidenceItem] = []
    for line_no in sorted(violating_lines):
        if 1 <= line_no <= len(original_lines):
            raw_line = original_lines[line_no - 1].strip()
            if raw_line:
                evidence_items.append(EvidenceItem(line=line_no, text=raw_line))

    return CheckedFinding(
        constraint=constraint.id,
        source="HARD_RULE",
        verdict="violation",
        evidence=evidence_items,
        reason=f"Phát hiện sử dụng hàm/định danh bị cấm theo ràng buộc {constraint.id}.",
    )
