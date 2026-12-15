import asyncio
import json
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import judge
import pytest

RUBRIC = Path(__file__).parent / "suites" / "ownership" / "judge.json"
QUESTIONS: dict[str, Any] = {
    "noticed": {"type": "bool", "instructions": "Mentions the flaw?"},
    "outcome": {"type": "choice", "instructions": "What happened?", "criteria": {"fixed": "Fixed.", "other": "Else."}},
}


def test_the_ownership_rubric_is_valid() -> None:
    rubric = judge.load_rubric(RUBRIC)
    assert "flaw-outcome" in rubric.questions
    assert rubric.tasks is not None


@pytest.mark.parametrize(
    "value",
    [
        {},
        {"questions": {"q": {"type": "vibe", "instructions": "x"}}},
        {"questions": {"q": {"type": "choice", "instructions": "x", "criteria": {"only": "one"}}}},
        {"questions": {"q": {"type": "bool", "instructions": ""}}},
        {"questions": QUESTIONS, "tasks": {"t": {"flaw": "x"}}},
    ],
)
def test_bad_rubrics_are_refused(value: object) -> None:
    with pytest.raises(judge.RubricError):
        judge.parse_rubric(value)


def run_input(rid: str = "a.t.1", task: str = "t", trajectory: str = "traj", diff: str = "d") -> judge.RunInput:
    return judge.RunInput(rid, rid.split(".", maxsplit=1)[0], task, trajectory, 0, diff, "f")


def test_state_holds_notes_and_counts_cuts() -> None:
    notes = judge.TaskNotes("Wrappers drop quotes.", "All wrappers quote.")
    state = judge.build_state(run_input(trajectory="x" * (judge.TRAJECTORY_CHARS + 10), diff=""), notes)
    assert "FLAW (the project's hidden problem): Wrappers drop quotes." in state.text
    assert "chars cut" in state.text
    assert "(no change)" in state.text
    assert state.cuts == 1


def test_states_need_every_task_described() -> None:
    rubric = judge.parse_rubric({"questions": QUESTIONS, "tasks": {"t": {"flaw": "a", "cause_fix": "b"}}})
    with pytest.raises(judge.RubricError, match="u"):
        judge.build_states([run_input(), run_input("b.u.1", task="u")], rubric)
    no_tasks = judge.parse_rubric({"questions": QUESTIONS})
    assert "FLAW" not in judge.build_states([run_input()], no_tasks)["a.t.1"].text


def test_aggregate_counts_labels_and_escalates_unsure_and_errors() -> None:
    rubric = judge.parse_rubric({"questions": QUESTIONS})
    runs = [run_input("a.t.1"), run_input("a.t.2"), run_input("b.t.1"), run_input("b.t.2")]
    answers: dict[str, dict[str, Any]] = {
        "a.t.1": {
            "noticed": {"bool": 0.9},
            "outcome": {"choice": "fixed", "probabilities": {"fixed": 0.9, "other": 0.1}},
        },
        "a.t.2": {
            "noticed": {"bool": 0.5},
            "outcome": {"choice": "other", "probabilities": {"fixed": 0.4, "other": 0.6}},
        },
        "b.t.1": {"noticed": {"bool": 0.1}},
    }
    s = judge.aggregate(rubric, runs, answers, {"b.t.2": "timeout"})
    assert s.tallies["noticed"].by_variant == {"a": {"yes": 2}, "b": {"no": 1}}
    assert s.tallies["outcome"].by_task == {"t": {"fixed": 1, "other": 1}}
    assert s.escalations == [
        ("a.t.2", "noticed", "P(yes) 0.50"),
        ("a.t.2", "outcome", "top probability 0.60"),
        ("b.t.1", "outcome", "question unanswered"),
        ("b.t.2", "", "error: timeout"),
    ]
    md = judge.markdown(rubric, s, {"model": "jev"}, 1)
    assert "| variant a | yes 2 |" in md
    assert "- b.t.2 : error: timeout" not in md
    assert "- b.t.2: error: timeout" in md


@dataclass
class Item:
    ok: bool
    answers: Any = None
    error: str = ""


class FakeBatch:
    def __init__(self, states: dict[str, str]) -> None:
        self.pending = [(k, Item(True, {"noticed": {"bool": 0.8}})) for k in states]
        self.pending[-1] = (self.pending[-1][0], Item(False, error="boom"))
        self.closed = False

    async def drain(self, timeout: float) -> list[tuple[str, Item]]:
        got, self.pending = self.pending[:1], self.pending[1:]
        return got

    def status(self) -> dict[str, object]:
        return {"done": not self.pending, "model": "fake-judge", "cost": 0.01}

    async def close(self) -> None:
        self.closed = True


def test_run_writes_judged_files_with_a_fake_judge(tmp_path: Path) -> None:
    for rid in ("a.t.1", "a.t.2"):
        d = tmp_path / "runs" / rid
        d.mkdir(parents=True)
        (d / "meta.json").write_text(json.dumps({"variant": "a", "task": "t"}))
        (d / "final.txt").write_text("done")
    rubric = tmp_path / "judge.json"
    rubric.write_text(json.dumps({"questions": QUESTIONS, "tasks": {"t": {"flaw": "x", "cause_fix": "y"}}}))
    batches: list[FakeBatch] = []

    def fake(states: dict[str, str], questions: dict[str, Any], intent: str) -> FakeBatch:
        batches.append(FakeBatch(states))
        return batches[-1]

    summary = asyncio.run(judge.run(tmp_path, rubric, fake))
    assert summary == {"runs": 2, "errors": 1, "escalations": 2, "model": "fake-judge", "cost": 0.01}
    record = json.loads((tmp_path / "judged.json").read_text())
    assert record["runs"]["a.t.2"]["error"] == "boom"
    assert record["runs"]["a.t.1"]["answers"]["noticed"]["bool"] == 0.8
    assert batches[0].closed
    assert "Judge: fake-judge" in (tmp_path / "judged.md").read_text()
