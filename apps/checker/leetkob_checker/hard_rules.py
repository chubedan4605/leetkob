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


_USER_TYPE_NODES = ("struct_specifier", "class_specifier", "union_specifier")
_DECLARATION_NODES = (
    "declaration",
    "parameter_declaration",
    "optional_parameter_declaration",
    "field_declaration",
    "for_range_loop",
)


def _declared_variable_name(declarator: Node | None, source_bytes: bytes) -> str | None:
    """Name declared by `x`, `*x`, `&x`, `x[3]`, `x = init`; None for functions and other shapes."""
    while declarator is not None:
        if declarator.type in ("identifier", "field_identifier"):
            return _node_text(declarator, source_bytes)
        if declarator.type in ("pointer_declarator", "array_declarator", "init_declarator"):
            declarator = declarator.child_by_field_name("declarator")
        elif declarator.type in ("reference_declarator", "parenthesized_declarator"):
            declarator = declarator.named_children[-1] if declarator.named_children else None
        else:
            return None
    return None


_SCOPE_NODES = (
    "compound_statement",
    "function_definition",
    "for_statement",
    "for_range_loop",
    "lambda_expression",
    "field_declaration_list",
    "translation_unit",
)
_STD_CALLS_WITH_USER_RESULT = frozenset({"max", "min", "move", "forward", "exchange", "get", "clamp", "addressof"})


def _scope_of(node: Node) -> Node:
    cur = node.parent
    while cur is not None and cur.type not in _SCOPE_NODES:
        cur = cur.parent
    return cur if cur is not None else node


def _initialiser(declarator: Node) -> Node | None:
    while declarator is not None and declarator.type in ("reference_declarator", "pointer_declarator"):
        declarator = declarator.named_children[-1] if declarator.named_children else None
    if declarator is not None and declarator.type == "init_declarator":
        return declarator.child_by_field_name("value")
    return None


def _is_indirect(declarator: Node | None) -> bool:
    """True when the declarator makes the variable an array or a pointer."""
    while declarator is not None:
        if declarator.type in ("pointer_declarator", "array_declarator"):
            return True
        if declarator.type in ("init_declarator", "reference_declarator", "parenthesized_declarator"):
            declarator = (
                declarator.child_by_field_name("declarator")
                if declarator.type == "init_declarator"
                else (declarator.named_children[-1] if declarator.named_children else None)
            )
        else:
            return False
    return False


def _enclosing_user_type(node: Node, source_bytes: bytes) -> str | None:
    cur = node.parent
    while cur is not None:
        if cur.type in _USER_TYPE_NODES:
            name = cur.child_by_field_name("name")
            if name is not None:
                return _node_text(name, source_bytes)
        cur = cur.parent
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
    # Members each user-defined type declares (fields and methods): type name -> member names.
    type_members: dict[str, set[str]] = {}
    # Every variable declaration: (name, scope node, type node, initialiser, array/pointer?).
    # Member-ban rule (`obj.m` with `m` forbidden), decided per use by `classify_object`:
    #   - object resolves to a user type declaring `m`            -> the student's own member, exempt;
    #   - object resolves to a std/builtin type                    -> banned use, violation;
    #   - object NOT resolvable and some user type declares `m`    -> `unsure` (goes to the TA, never
    #     a hard-rule deduction), unless another unambiguous banned use exists (then violation);
    #   - object NOT resolvable and no user type declares `m`      -> violation.
    # Resolved: user types by base name (`Buf<int>` -> `Buf`), `this`, `*p`/`p->`, subscripts of
    # arrays/pointers of a user type, `auto`/`auto&`/`auto*` initialised from a resolvable
    # identifier, `&x`, a constructor call `S(...)`, or a literal / `std::` call (std type), and
    # the innermost declaration visible at the use (function/block scope, not one map per name).
    # Not resolved (-> unsure): member chains (`a.b.m`), call results, `operator[]` of a user
    # type, aliases (`using T = S`), types that merely mention a user type (`std::vector<S>`).
    # shortcut: `std::max/min/...` calls are treated as unresolved; upgrade with return-type inference.
    var_decls: list[tuple[str, Node, Node | None, Node | None, bool]] = []
    has_using_namespace_std = False
    using_imported_symbols: set[str] = set()  # e.g. `using std::sort;` -> "sort"
    namespace_aliases: dict[str, str] = {}  # alias -> target namespace
    violating_lines: set[int] = set()
    unsure_lines: set[int] = set()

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
            # A member the student declares (`int rbegin() {...}`) belongs to that type only.
            owner = _enclosing_user_type(node, source_bytes)
            if owner is not None:
                type_members.setdefault(owner, set()).add(_node_text(node, source_bytes))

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

        if node.type in _DECLARATION_NODES:
            type_node = node.child_by_field_name("type")
            for decl in node.children_by_field_name("declarator"):
                var = _declared_variable_name(decl, source_bytes)
                if var:
                    var_decls.append(
                        (var, _scope_of(node), type_node, _initialiser(decl), _is_indirect(decl))
                    )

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

    user_types = set(type_members)
    alias_names: set[str] = set()

    def _collect_aliases(node: Node) -> None:
        if node.type in ("alias_declaration", "type_definition"):
            decl = node.child_by_field_name("name") or node.child_by_field_name("declarator")
            if decl is not None:
                alias_names.add(_node_text(decl, source_bytes))
        for child in node.children:
            _collect_aliases(child)

    _collect_aliases(tree.root_node)

    # Result of resolving an object: ("user", type name), ("other", None) or None (unresolved).
    Resolved = tuple[str, str | None] | None

    def type_of_type_node(type_node: Node | None, init: Node | None, pos: int, depth: int) -> Resolved:
        if type_node is None:
            return None
        if type_node.type == "placeholder_type_specifier":
            return type_of_expr(init, pos, depth + 1) if init is not None else None
        base = type_node
        if base.type in ("struct_specifier", "class_specifier", "union_specifier", "template_type"):
            base = base.child_by_field_name("name") or base
        if base.type == "type_identifier":
            name = _node_text(base, source_bytes)
            if name in alias_names:
                return None
            if name in user_types:
                return ("user", name)
        # Any other type that mentions a user type (`std::vector<S>`) or a name we cannot place stays unresolved.
        for ident in _walk_type_identifiers(type_node):
            if ident in user_types or ident in alias_names:
                return None
        return ("other", None)

    def _walk_type_identifiers(node: Node):
        if node.type == "type_identifier":
            yield _node_text(node, source_bytes)
        for child in node.children:
            yield from _walk_type_identifiers(child)

    def lookup(name: str, pos: int, depth: int) -> tuple[Resolved, bool]:
        """Innermost declaration of `name` visible at byte `pos`: (type, is array/pointer)."""
        best = None
        for var, scope, type_node, init, indirect in var_decls:
            if var != name or not (scope.start_byte <= pos <= scope.end_byte):
                continue
            decl_pos = type_node.start_byte if type_node is not None else scope.start_byte
            if scope.type != "field_declaration_list" and decl_pos > pos:
                continue
            key = (scope.start_byte, decl_pos)
            if best is None or key >= best[0]:
                best = (key, type_node, init, indirect)
        if best is None or depth > 8:
            return None, False
        _, type_node, init, indirect = best
        return type_of_type_node(type_node, init, best[0][1], depth), indirect

    def type_of_expr(expr: Node | None, pos: int, depth: int) -> Resolved:
        while expr is not None and expr.type in ("parenthesized_expression", "pointer_expression"):
            expr = expr.named_children[0] if expr.named_children else None
        if expr is None:
            return None
        if expr.type == "this":
            owner = _enclosing_user_type(expr, source_bytes)
            return ("user", owner) if owner in user_types else None
        if expr.type == "identifier":
            return lookup(_node_text(expr, source_bytes), expr.start_byte, depth)[0]
        if expr.type == "subscript_expression":
            arg = expr.child_by_field_name("argument")
            while arg is not None and arg.type == "parenthesized_expression":
                arg = arg.named_children[0] if arg.named_children else None
            if arg is not None and arg.type == "identifier":
                res, indirect = lookup(_node_text(arg, source_bytes), arg.start_byte, depth)
                if res is not None and (res[0] == "other" or indirect):
                    return res
            return None
        if expr.type in ("string_literal", "number_literal", "char_literal", "true", "false", "raw_string_literal"):
            return ("other", None)
        if expr.type == "call_expression":
            fn = expr.child_by_field_name("function")
            fn_txt = _node_text(fn, source_bytes).split("<", 1)[0].strip() if fn is not None else ""
            if fn_txt.startswith("std::"):
                return None if fn_txt.rsplit("::", 1)[-1] in _STD_CALLS_WITH_USER_RESULT else ("other", None)
            if fn_txt in user_types:
                return ("user", fn_txt)
        return None

    def classify_object(field_node: Node, member: str) -> str:
        """'exempt' | 'violation' | 'unsure' for the use `obj.member` of a forbidden member name."""
        res = type_of_expr(field_node.child_by_field_name("argument"), field_node.start_byte, 0)
        if res is None:
            return "unsure" if any(member in ms for ms in type_members.values()) else "violation"
        if res[0] == "user" and member in type_members.get(res[1] or "", set()):
            return "exempt"
        return "violation"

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
                    owner = _enclosing_user_type(node, source_bytes)
                    own_member = owner is not None and base_fn in type_members.get(owner, set())
                    if base_fn in unqualified_forbidden and base_fn not in user_defined_functions and not own_member:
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
            if name in unqualified_forbidden:
                verdict = classify_object(node, name)
                if verdict == "violation":
                    violating_lines.add(node.start_point[0] + 1)
                elif verdict == "unsure":
                    unsure_lines.add(node.start_point[0] + 1)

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

    def evidence_for(lines: set[int]) -> list[EvidenceItem]:
        items: list[EvidenceItem] = []
        for line_no in sorted(lines):
            if 1 <= line_no <= len(original_lines) and original_lines[line_no - 1].strip():
                items.append(EvidenceItem(line=line_no, text=original_lines[line_no - 1].strip()))
        return items

    if not violating_lines and unsure_lines:
        return CheckedFinding(
            constraint=constraint.id,
            source="HARD_RULE",
            verdict="unsure",
            evidence=evidence_for(unsure_lines),
            reason="Không xác định được kiểu của đối tượng gọi thành viên bị cấm, trong khi bài tự định nghĩa thành viên cùng tên; TA cần xem tay.",
            unsure_reason="MODEL_RETURNED_UNSURE",
        )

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
