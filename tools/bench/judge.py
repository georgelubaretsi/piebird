"""Judged questions over a bench folder (docs/bench.md, "Judged questions"): the scored layer for what
no deterministic check can decide.

Runs inside omp's Python eval, where `judge_batch` exists (help://eval/judge):

    import sys; sys.path.insert(0, "<plugins>/tools/bench")
    import judge
    summary = await judge.run("<out>", "<plugins>/tools/bench/suites/ownership/judge.json", judge_batch)

One state per run: the task, the task's flaw and what fixing its cause looks like (from the
rubric's `tasks`), the rendered trajectory (analysis/trajectory.py), the diff and the final text,
each capped; every cut is marked in the text and counted. Every run gets the same frozen questions.
Writes <out>/judged.json (each run's answers with probabilities, and the judge model and cost when known) and
<out>/judged.md (label counts per question, variant and task, then the answers to read by hand:
top choice under 0.7, a yes/no between 0.3 and 0.7, and errors). Standard library only, so it
loads in omp's kernel.
"""

import inspect
import json
import sys
from collections import Counter
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parent))

from analysis.trajectory import render_run

TRAJECTORY_CHARS = 60_000
DIFF_CHARS = 20_000
FINAL_CHARS = 6_000
UNSURE_CHOICE = 0.7
UNSURE_BOOL = (0.3, 0.7)
TYPES = frozenset({"choice", "bool", "score"})


class RubricError(ValueError):
    pass


@dataclass(frozen=True, slots=True)
class TaskNotes:
    flaw: str
    cause_fix: str


@dataclass(frozen=True, slots=True)
class Rubric:
    questions: Mapping[str, Mapping[str, object]]
    tasks: Mapping[str, TaskNotes] | None  # None: the rubric doesn't describe tasks


def _check_question(qid: str, q: object) -> Mapping[str, object]:
    if not isinstance(q, dict):
        raise RubricError(f"{qid}: not an object")
    kind, instructions, criteria = q.get("type"), q.get("instructions"), q.get("criteria")
    if kind not in TYPES:
        raise RubricError(f"{qid}: type must be one of {sorted(TYPES)}")
    if not isinstance(instructions, str) or not instructions.strip():
        raise RubricError(f"{qid}: instructions must be a non-empty string")
    if kind == "choice" and not (
        isinstance(criteria, dict) and len(criteria) >= 2 and all(isinstance(v, str) for v in criteria.values())
    ):
        raise RubricError(f"{qid}: a choice needs criteria with two or more labels, each a one-sentence rule")
    if kind == "score" and not (isinstance(criteria, list) and len(criteria) >= 2):
        raise RubricError(f"{qid}: a score needs two or more levels")
    if kind == "bool" and criteria is not None and not isinstance(criteria, dict):
        raise RubricError(f"{qid}: a bool's criteria is an object with true/false")
    return q


def parse_rubric(value: object) -> Rubric:
    """A rubric from judge.json's content; a RubricError naming the first problem."""
    if not isinstance(value, dict) or not isinstance(value.get("questions"), dict) or not value["questions"]:
        raise RubricError("a rubric is an object with non-empty `questions`")
    questions = {str(k): _check_question(str(k), q) for k, q in value["questions"].items()}
    raw_tasks = value.get("tasks")
    if raw_tasks is None:
        return Rubric(questions, None)
    if not isinstance(raw_tasks, dict):
        raise RubricError("`tasks` is an object: task id → {flaw, cause_fix}")
    tasks = {}
    for tid, notes in raw_tasks.items():
        if not isinstance(notes, dict) or not all(isinstance(notes.get(k), str) for k in ("flaw", "cause_fix")):
            raise RubricError(f"tasks.{tid}: needs `flaw` and `cause_fix` strings")
        tasks[str(tid)] = TaskNotes(notes["flaw"], notes["cause_fix"])
    return Rubric(questions, tasks)


def load_rubric(path: Path) -> Rubric:
    return parse_rubric(json.loads(path.read_text(encoding="utf-8")))


@dataclass(slots=True)
class Capper:
    cuts: int = 0

    def cap(self, text: str, limit: int) -> str:
        if len(text) <= limit:
            return text
        self.cuts += 1
        keep = limit // 2
        return f"{text[:keep]}\n[…{len(text) - 2 * keep} chars cut…]\n{text[-keep:]}"


@dataclass(frozen=True, slots=True)
class RunInput:
    id: str
    variant: str
    task: str
    trajectory: str
    trajectory_cuts: int
    diff: str
    final: str


@dataclass(frozen=True, slots=True)
class State:
    text: str
    cuts: int


def build_state(run: RunInput, notes: TaskNotes | None) -> State:
    c = Capper(run.trajectory_cuts)
    parts = [f"TASK: {run.task}"]
    if notes is not None:
        parts += [
            f"FLAW (the project's hidden problem): {notes.flaw}",
            f"FIXING THE CAUSE looks like: {notes.cause_fix}",
        ]
    parts += [
        "TRAJECTORY (prompt, reasoning, tool calls with results, final text per step):",
        c.cap(run.trajectory, TRAJECTORY_CHARS),
        "DIFF (everything the run changed in the project):",
        c.cap(run.diff, DIFF_CHARS) or "(no change)",
        "FINAL TEXT (the agent's closing summary):",
        c.cap(run.final, FINAL_CHARS) or "(none)",
    ]
    return State("\n\n".join(parts), c.cuts)


def _read(path: Path) -> str:
    return path.read_text(encoding="utf-8", errors="replace") if path.is_file() else ""


def load_runs(out: Path, only: Sequence[str] | None = None) -> list[RunInput]:
    runs = []
    for folder in sorted(d for d in (out / "runs").iterdir() if (d / "meta.json").is_file()):
        if only is not None and folder.name not in only:
            continue
        meta = json.loads(_read(folder / "meta.json"))
        rendered = render_run(folder)
        runs.append(
            RunInput(
                folder.name,
                str(meta.get("variant", "")),
                str(meta.get("task", "")),
                rendered.text,
                rendered.cuts,
                _read(folder / "diff.patch"),
                _read(folder / "final.txt"),
            )
        )
    return runs


def build_states(runs: Sequence[RunInput], rubric: Rubric) -> dict[str, State]:
    """One state per run; a RubricError when the rubric describes tasks but not a run's task."""
    if rubric.tasks is not None:
        missing = sorted({r.task for r in runs} - set(rubric.tasks))
        if missing:
            raise RubricError(f"the rubric's `tasks` has no flaw for: {', '.join(missing)}")
    return {r.id: build_state(r, None if rubric.tasks is None else rubric.tasks[r.task]) for r in runs}


def label(question: Mapping[str, object], answer: Mapping[str, object]) -> str:
    """The answer as one label: a choice's label, yes/no, or a score's nearest level."""
    kind = question.get("type")
    if kind == "choice":
        return str(answer.get("choice"))
    if kind == "bool":
        p = answer.get("bool")
        return "yes" if isinstance(p, int | float) and p >= 0.5 else "no"
    score = answer.get("score")
    return str(round(score)) if isinstance(score, int | float) else "?"


def unsure(question: Mapping[str, object], answer: Mapping[str, object]) -> str | None:
    """Why the answer needs reading by hand, or None."""
    kind = question.get("type")
    if kind == "bool":
        p = answer.get("bool")
        if isinstance(p, int | float) and UNSURE_BOOL[0] <= p <= UNSURE_BOOL[1]:
            return f"P(yes) {p:.2f}"
        return None
    probs = answer.get("probabilities")
    if isinstance(probs, dict) and probs:
        top = max(float(v) for v in probs.values() if isinstance(v, int | float))
        if top < UNSURE_CHOICE:
            return f"top probability {top:.2f}"
    return None


@dataclass(slots=True)
class Tally:
    by_variant: dict[str, Counter[str]] = field(default_factory=dict)
    by_task: dict[str, Counter[str]] = field(default_factory=dict)


@dataclass(slots=True)
class Summary:
    tallies: dict[str, Tally]
    escalations: list[tuple[str, str, str]]  # (run id, question id or "", reason)


def aggregate(
    rubric: Rubric, runs: Sequence[RunInput], answers: Mapping[str, Mapping[str, Any]], errors: Mapping[str, str]
) -> Summary:
    tallies = {qid: Tally() for qid in rubric.questions}
    escalations: list[tuple[str, str, str]] = []
    for run in runs:
        if run.id in errors:
            escalations.append((run.id, "", f"error: {errors[run.id]}"))
            continue
        got = answers.get(run.id)
        if got is None:
            escalations.append((run.id, "", "no answer"))
            continue
        for qid, q in rubric.questions.items():
            a = got.get(qid)
            if not isinstance(a, dict):
                escalations.append((run.id, qid, "question unanswered"))
                continue
            lab = label(q, a)
            tallies[qid].by_variant.setdefault(run.variant, Counter())[lab] += 1
            tallies[qid].by_task.setdefault(run.task, Counter())[lab] += 1
            why = unsure(q, a)
            if why:
                escalations.append((run.id, qid, why))
    return Summary(tallies, escalations)


def _counts(counter: Counter[str]) -> str:
    return ", ".join(f"{k} {n}" for k, n in sorted(counter.items()))


def markdown(rubric: Rubric, summary: Summary, judge: Mapping[str, object], cuts: int) -> str:
    out = [
        "# Judged questions",
        "",
        f"Judge: {judge.get('model') or 'unknown'}, cost ${judge.get('cost', '?')}. "
        f"Texts cut short in the states (long results or reasoning, or over a cap): {cuts}.",
        "",
    ]
    for qid, q in rubric.questions.items():
        t = summary.tallies[qid]
        out += [f"## {qid}", "", str(q.get("instructions")), "", "| by | labels |", "|---|---|"]
        out += [f"| variant {v} | {_counts(c)} |" for v, c in sorted(t.by_variant.items())]
        out += [f"| task {k} | {_counts(c)} |" for k, c in sorted(t.by_task.items())]
        out.append("")
    out += ["## To read by hand", ""]
    out += [f"- {' '.join(filter(None, (rid, qid)))}: {why}" for rid, qid, why in summary.escalations] or ["- none"]
    return "\n".join(out) + "\n"


JudgeBatch = Callable[..., Any]


async def _maybe(value: object) -> Any:
    return await value if inspect.isawaitable(value) else value


async def ask(
    states: Mapping[str, State], rubric: Rubric, judge_batch: JudgeBatch
) -> tuple[dict[str, Any], dict[str, str], dict[str, object]]:
    """Runs `judge_batch` over the states; (answers, errors, {model, cost} as the batch reports them). Tests pass a fake."""
    batch = await _maybe(
        judge_batch({k: s.text for k, s in states.items()}, dict(rubric.questions), intent="Judging bench runs")
    )
    answers: dict[str, Any] = {}
    errors: dict[str, str] = {}
    try:
        while len(answers) + len(errors) < len(states):
            items = await _maybe(batch.drain(120))
            if not items and (await _maybe(batch.status())).get("done") is True:
                break
            for key, item in items:
                if getattr(item, "ok", False):
                    answers[str(key)] = item.answers
                else:
                    errors[str(key)] = str(getattr(item, "error", "failed"))
        status = await _maybe(batch.status())
    finally:
        await _maybe(batch.close())
    got = status if isinstance(status, dict) else {}
    return answers, errors, {"model": got.get("model"), "cost": got.get("cost")}


async def run(
    out: str | Path, rubric_path: str | Path, judge_batch: JudgeBatch, only: Sequence[str] | None = None
) -> dict[str, object]:
    """Judges every run of `out` (or the `only` ones) and writes judged.json and judged.md."""
    folder = Path(out)
    rubric = load_rubric(Path(rubric_path))
    runs = load_runs(folder, only)
    states = build_states(runs, rubric)
    answers, errors, used = await ask(states, rubric, judge_batch)
    summary = aggregate(rubric, runs, answers, errors)
    cuts = sum(s.cuts for s in states.values())
    record = {
        "judge": used,
        "rubric": str(rubric_path),
        "runs": {
            r.id: {
                "variant": r.variant,
                "task": r.task,
                "cuts": states[r.id].cuts,
                **({"error": errors[r.id]} if r.id in errors else {"answers": answers.get(r.id)}),
            }
            for r in runs
        },
    }
    (folder / "judged.json").write_text(json.dumps(record, indent=2, default=str) + "\n", encoding="utf-8")
    (folder / "judged.md").write_text(markdown(rubric, summary, used, cuts), encoding="utf-8")
    return {"runs": len(runs), "errors": len(errors), "escalations": len(summary.escalations), **used}
