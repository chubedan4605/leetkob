from __future__ import annotations

import pytest

from leetkob_checker.hard_rules import check_forbidden_constraint
from leetkob_checker.sanitizer import sanitize_cpp_preserving_lines
from leetkob_checker.schemas import ConstraintSpec


def _check(description: str, code: str):
    sanitized, original = sanitize_cpp_preserving_lines(code)
    return check_forbidden_constraint(
        ConstraintSpec(id="C1", text=description, deduction=1), sanitized, original
    )


LOOPS = "Do not use loop statements: `for`, `while`, `do`-`while`, range-based `for`, or `goto`."


@pytest.mark.parametrize(
    "body,line",
    [
        ("for (int i = 0; i < 3; i++) {}", 2),
        ("int i = 0;\n  while (i < 3) i++;", 3),
        ("int i = 0;\n  do { i++; } while (i < 3);", 3),
        ("int a[2] = {1, 2};\n  for (int x : a) {}", 3),
        ("l: goto l;", 2),
    ],
)
def test_keyword_ban_flags_the_statement(body: str, line: int) -> None:
    res = _check(LOOPS, f"int main() {{\n  {body}\n}}\n")
    assert res.verdict == "violation"
    assert any(e.line == line for e in res.evidence)


def test_keyword_ban_ignores_comments_strings_and_identifiers() -> None:
    code = 'int main() {\n  // for while goto\n  const char* s = "for (;;)";\n  int format = 1, doo = 2;\n  return format + doo;\n}\n'
    assert _check(LOOPS, code).verdict == "pass"


REV = "Do not use `std::reverse`, or reverse iterators (`rbegin`, `rend`, `std::reverse_iterator`)."


def test_member_ban_flags_member_call() -> None:
    res = _check(REV, "#include <string>\nint main() {\n  std::string w;\n  auto r = w.rbegin();\n}\n")
    assert res.verdict == "violation" and res.evidence[0].line == 4


def test_member_ban_spares_own_member() -> None:
    code = "struct S {\n  int rbegin() { return 0; }\n};\nint main() {\n  S s;\n  return s.rbegin();\n}\n"
    assert _check(REV, code).verdict == "pass"


CONT = "Do not use any of these standard containers: `std::vector`, `std::string`."


def test_type_ban_flags_unqualified_type_under_using_namespace_std() -> None:
    code = "#include <vector>\nusing namespace std;\nint main() {\n  vector<int> a;\n}\n"
    res = _check(CONT, code)
    assert res.verdict == "violation" and res.evidence[0].line == 4


def test_type_ban_spares_unqualified_type_without_std_in_scope() -> None:
    assert _check(CONT, "struct vector { int n; };\nint main() {\n  vector v;\n}\n").verdict == "pass"
    code = "using namespace std;\nstruct vector { int n; };\nint main() {\n  vector v;\n}\n"
    assert _check(CONT, code).verdict == "pass"


def test_member_ban_not_exempted_by_unrelated_type_declaring_same_name() -> None:
    code = "#include <string>\nstruct S { int rbegin; };\nint main() {\n  std::string w;\n  auto it = w.rbegin();\n}\n"
    res = _check(REV, code)
    assert res.verdict == "violation" and res.evidence[0].line == 5


def test_member_ban_spares_member_of_user_type_declaring_it() -> None:
    code = "struct Buf { char* rbegin(); };\nint main() {\n  Buf b;\n  b.rbegin();\n  Buf* p = &b;\n  p->rbegin();\n}\n"
    assert _check(REV, code).verdict == "pass"


def test_member_ban_spares_own_member_use_inside_own_method() -> None:
    code = "struct S {\n  int rbegin() { return 0; }\n  int f() { return this->rbegin() + (*this).rbegin(); }\n};\n"
    assert _check(REV, code).verdict == "pass"


def test_member_ban_flags_auto_object_from_std_string() -> None:
    code = "#include <string>\nstruct S { int rbegin() { return 0; } };\nint main() {\n  auto w = std::string(\"a\");\n  auto it = w.rbegin();\n}\n"
    res = _check(REV, code)
    assert res.verdict == "violation" and res.evidence[0].line == 5


def test_member_ban_spares_unqualified_own_member_call() -> None:
    code = "struct S {\n  int rbegin() { return 0; }\n  int f() { return rbegin(); }\n};\n"
    assert _check(REV, code).verdict == "pass"


@pytest.mark.parametrize(
    "code",
    [
        # (a) template user type, resolved by its base name
        "template <class T> struct Buf { T* rbegin(); };\nint main() {\n  Buf<int> b;\n  b.rbegin();\n}\n",
        # (b) element of an array / pointer of a user type
        "struct S { int rbegin(); };\nint main() {\n  S a[2];\n  a[0].rbegin();\n  S* p = a;\n  p[1].rbegin();\n}\n",
        # (c) reference and auto aliases of a user object
        "struct S { int rbegin(); };\nint main() {\n  S s;\n  auto& r = s;\n  r.rbegin();\n  S& q = s;\n  q.rbegin();\n  const auto& c = s;\n  c.rbegin();\n}\n",
        # (d) same name declared in another function with another type
        "#include <string>\nstruct S { int rbegin(); };\nvoid f() {\n  std::string x;\n}\nint main() {\n  S x;\n  x.rbegin();\n}\n",
    ],
)
def test_member_ban_spares_user_type_object_in_every_resolvable_shape(code: str) -> None:
    assert _check(REV, code).verdict == "pass"


def test_member_ban_uses_the_declaration_visible_at_the_use() -> None:
    code = "#include <string>\nstruct S { int rbegin(); };\nvoid f() {\n  std::string x;\n  x.rbegin();\n}\nint main() {\n  S x;\n  x.rbegin();\n}\n"
    res = _check(REV, code)
    assert res.verdict == "violation" and [e.line for e in res.evidence] == [5]


def test_member_ban_unresolvable_object_with_user_member_goes_to_the_ta() -> None:
    code = "struct In { int rbegin(); };\nstruct S { In inner; };\nint main() {\n  S s;\n  s.inner.rbegin();\n}\n"
    res = _check(REV, code)
    assert res.verdict == "unsure" and res.source == "HARD_RULE" and res.unsure_reason is not None
    assert [e.line for e in res.evidence] == [5]


def test_member_ban_unresolvable_object_is_a_violation_when_no_user_type_declares_it() -> None:
    code = "struct S { int n; };\nint main() {\n  S s;\n  s.inner.rbegin();\n}\n"
    assert _check(REV, code).verdict == "violation"


def test_member_ban_unambiguous_use_beats_unsure() -> None:
    code = "#include <string>\nstruct In { int rbegin(); };\nstruct S { In inner; };\nint main() {\n  S s;\n  s.inner.rbegin();\n  std::string w;\n  w.rbegin();\n}\n"
    res = _check(REV, code)
    assert res.verdict == "violation" and [e.line for e in res.evidence] == [8]
