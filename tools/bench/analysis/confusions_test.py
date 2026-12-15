import json
from pathlib import Path

from analysis.confusions import (
    Analyzed,
    Answer,
    check_quotes,
    collect,
    group,
    markdown,
    normalize,
    parse_answer,
    render,
)

TRAJECTORY = "=== Step 1 ===\n[s1 thinking] Hmm, the  linter\nis not installed.\n[s1.c1] bash: ruff check\n"


def confusion(
    what: str = "linter missing", cause: str = "project", evidence: str = "linter is not installed"
) -> dict[str, object]:
    return {"what": what, "cause": cause, "evidence": evidence, "where": "s1.c1", "cost": 2}


def answer_text(**lists: object) -> str:
    return json.dumps({"confusions": [], "falseBeliefs": [], "workarounds": [], **lists})


def test_parses_answer_wrapped_in_a_fence() -> None:
    got = parse_answer("```json\n" + answer_text(confusions=[confusion()]) + "\n```")
    assert isinstance(got, Answer)
    assert got.confusions[0].cost == 2
    assert got.invalid == 0


def test_unparseable_answers_give_a_reason() -> None:
    assert isinstance(parse_answer("I think the agent was fine."), str)
    got = parse_answer("[1, 2]")
    assert isinstance(got, str)
    assert got.startswith("not")
    assert parse_answer('{"confusions": {}}') == "not a list: confusions"


def test_items_of_the_wrong_shape_are_dropped_and_counted() -> None:
    bad = [
        confusion(cause="weather"),
        {**confusion(), "cost": "two"},
        {**confusion(), "cost": True},
        {**confusion(), "what": ""},
        "text",
    ]
    got = parse_answer(
        answer_text(
            confusions=[confusion(), *bad], falseBeliefs=[{"belief": "x"}], workarounds=[{"what": "a", "instead": "b"}]
        )
    )
    assert isinstance(got, Answer)
    assert len(got.confusions) == 1
    assert len(got.workarounds) == 1
    assert got.invalid == 6


def test_quotes_must_appear_in_the_trajectory_whitespace_aside() -> None:
    parsed = parse_answer(
        answer_text(
            confusions=[confusion(evidence="the linter is not installed"), confusion(evidence="linter was missing")],
            falseBeliefs=[{"belief": "b", "evidence": '"ruff check"'}, {"belief": "b", "evidence": "made up"}],
        )
    )
    assert isinstance(parsed, Answer)
    got = check_quotes(parsed, TRAJECTORY)
    assert [c.evidence for c in got.confusions] == ["the linter is not installed"]
    assert len(got.false_beliefs) == 1
    assert got.unquoted == 2


def test_normalize_ignores_case_order_and_filler() -> None:
    assert normalize("The linter is missing") == normalize("Missing LINTER")
    assert normalize("linter missing") != normalize("wrapper drops quotes")


def run(rid: str, variant: str, task: str, *items: dict[str, object]) -> Analyzed:
    return Analyzed(rid, variant, task, {"analyzed": True, "confusions": list(items)})


def test_groups_by_cause_and_description_cheapest_first() -> None:
    runs = [
        run("a.t.1", "a", "t", confusion("model misread", cause="model", evidence="q1")),
        run(
            "a.t.2",
            "a",
            "t",
            confusion("Linter missing", evidence="q2"),
            confusion("the linter is missing", evidence="q3"),
        ),
        run("b.t.1", "b", "t", confusion("missing linter", evidence="q4")),
        run("b.u.1", "b", "u", confusion("missing linter", cause="tool", evidence="q5")),
    ]
    groups = group(runs)
    assert [(g.cause, len(g.runs)) for g in groups] == [("project", 2), ("tool", 1), ("model", 1)]
    first = groups[0]
    assert first.variants == {"a": 1, "b": 1}
    assert first.cost == 6
    assert first.examples == [("a.t.2", "q2"), ("b.t.1", "q4")]


def test_markdown_lists_candidates_and_unanalyzed() -> None:
    runs = [
        run("a.t.1", "a", "t", confusion()),
        run("a.t.2", "a", "t", confusion()),
        Analyzed("a.t.3", "a", "t", {"analyzed": False, "reason": "not JSON"}),
    ]
    md = markdown(runs)
    assert "## [project] linter missing" in md
    assert "Candidate rubric questions" in md
    assert "- a.t.3: not JSON" in md
    assert "Runs analyzed: 2; unanalyzed: 1" in md


def test_render_then_collect_with_a_replaced_model(tmp_path: Path) -> None:
    folder = tmp_path / "runs" / "a.t.1"
    folder.mkdir(parents=True)
    (folder / "meta.json").write_text(json.dumps({"variant": "a", "task": "t"}))
    (folder / "prompt.txt").write_text("Check the code; the linter is not installed?")
    assert render(tmp_path, None) == ["a.t.1"]
    assert (folder / "analysis-prompt.txt").read_text().endswith((folder / "trajectory.txt").read_text())
    (folder / "analysis-answer.txt").write_text(answer_text(confusions=[confusion(), confusion(evidence="nope")]))
    (folder / "analysis-run.json").write_text(json.dumps({"model": "m"}))
    collect(tmp_path)
    rec = json.loads((folder / "analysis.json").read_text())
    assert rec["analyzed"] is True
    assert rec["model"] == "m"
    assert rec["droppedUnquoted"] == 1
    assert "linter missing" in (tmp_path / "confusions.md").read_text()


def test_failed_model_call_is_unanalyzed(tmp_path: Path) -> None:
    folder = tmp_path / "runs" / "a.t.1"
    folder.mkdir(parents=True)
    (folder / "meta.json").write_text(json.dumps({"variant": "a", "task": "t"}))
    render(tmp_path, ["a.t.1"])
    (folder / "analysis-answer.txt").write_text(answer_text())
    (folder / "analysis-run.json").write_text(json.dumps({"error": "omp exited 1"}))
    collect(tmp_path)
    rec = json.loads((folder / "analysis.json").read_text())
    assert rec["analyzed"] is False
    assert "omp exited 1" in rec["reason"]
