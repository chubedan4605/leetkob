from __future__ import annotations

import json
from pathlib import Path

import pytest

from leetkob_checker.cli import load_constraints, run_dataset_cli
from leetkob_checker.hard_rules import extract_forbidden_symbols, is_forbidden_list_constraint
from leetkob_checker.schemas import ConstraintSpec

PUBLISHED = Path(__file__).resolve().parents[3] / "leetkob-eval"
pytestmark = pytest.mark.skipif(not PUBLISHED.is_dir(), reason="leetkob-eval not present")


def _problem_dirs() -> list[Path]:
    return sorted(p for p in (PUBLISHED / "problems").iterdir() if p.is_dir())


def test_published_constraints_load_through_cli_reader() -> None:
    for prob in _problem_dirs():
        raw = json.loads((prob / "constraints.json").read_text(encoding="utf-8"))
        loaded = load_constraints(prob / "constraints.json")
        assert [c.id for c in loaded] == [item["id"] for item in raw]
        assert [c.description for c in loaded] == [item["text"] for item in raw]


def test_description_key_still_accepted() -> None:
    spec = ConstraintSpec.model_validate({"id": "C1", "description": "Do not use `goto`.", "deduction": 2})
    assert spec.description == "Do not use `goto`." and spec.deduction == 2


def test_published_ban_lists_follow_readme_rule() -> None:
    for prob in _problem_dirs():
        for c in load_constraints(prob / "constraints.json"):
            starts = c.description.startswith(("Do not use", "Do not call"))
            assert is_forbidden_list_constraint(c.description) == starts, (prob.name, c.id)
            if starts:
                assert extract_forbidden_symbols(c.description)


def test_model_off_run_on_published_set_has_one_row_per_pair(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("MODEL_OFF", "1")
    out = tmp_path / "pred.jsonl"
    written = run_dataset_cli(PUBLISHED, out, provider_factory=lambda: pytest.fail("no provider"))
    labels = [json.loads(x) for x in (PUBLISHED / "labels.jsonl").read_text().splitlines() if x.strip()]
    rows = [json.loads(x) for x in out.read_text().splitlines()]
    assert written == len(labels) == len(rows)
    assert {(r["solution"], r["constraint"]) for r in rows} == {
        (l["solution"], l["constraint"]) for l in labels
    }
    by_label = {(l["solution"], l["constraint"]): l["label"] for l in labels}
    wrongful = [r for r in rows if r["verdict"] == "violation" and by_label[(r["solution"], r["constraint"])] == "pass"]
    assert wrongful == []
