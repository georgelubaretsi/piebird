import json
import shutil
from pathlib import Path

from analysis.model import Context, Meta, Run

JOURNAL = Path(__file__).parent / "testdata" / "omp-journal.jsonl"


def make_run(tmp_path: Path, folder: Path) -> Run:
    meta = Meta("v.t.1", "v", "t", 1, 0, timed_out=False, seconds=1.0, error=None)
    return Run(folder, meta, Context(tmp_path, "rules/x.md", None, tmp_path / "temp"))


def test_a_prompt_run_has_one_step_from_its_folder(tmp_path: Path) -> None:
    folder = tmp_path / "run"
    folder.mkdir()
    (folder / "prompt.txt").write_text("do it")
    (folder / "final.txt").write_text("done")
    shutil.copy(JOURNAL, folder / "journal.jsonl")
    run = make_run(tmp_path, folder)
    assert not run.has_steps
    [step] = run.steps
    assert (step.index, step.prompt, step.final) == (1, "do it", "done")
    assert step.calls is not None
    assert len(step.calls) == 5
    assert run.usage == step.usage
    assert run.usage is not None
    assert run.usage.turns == 3
    assert run.signals == step.signals


def test_a_steps_run_has_each_step_in_order_and_sums_their_usage(tmp_path: Path) -> None:
    folder = tmp_path / "run"
    for k in (1, 2, 10):
        step = folder / "steps" / str(k)
        step.mkdir(parents=True)
        (step / "prompt.txt").write_text(f"prompt {k}")
        (step / "final.txt").write_text(f"final {k}")
        (step / "meta.json").write_text(json.dumps({"exitCode": 0}))
        if k != 2:
            shutil.copy(JOURNAL, step / "journal.jsonl")
    run = make_run(tmp_path, folder)
    assert run.has_steps
    assert [(s.index, s.final) for s in run.steps] == [(1, "final 1"), (2, "final 2"), (10, "final 10")]
    assert run.steps[1].calls is None
    assert run.steps[1].usage is None
    assert run.usage is not None
    assert run.usage.turns == 6
    assert run.signals is None  # no run-level journal.jsonl
