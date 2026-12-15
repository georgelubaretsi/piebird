"""The free-form confusion pass's pure part (docs/bench.md, "Confusion analysis").

`python -m analysis.confusions render [--only ids] <out>` (from tools/bench) writes each run's
trajectory to runs/<id>/trajectory.txt and prints the ids as JSON; with the model's instruction before it in
runs/<id>/analysis-prompt.txt; tools/bench/analyze.ts asks a model about each and leaves its answer in runs/<id>/analysis-answer.txt. Then
`python -m analysis.confusions collect <out>` validates every answer into runs/<id>/analysis.json
and writes <out>/confusions.md.

A model only describes here: nothing it says changes a check's result. Its answer must be one
JSON object of the shape in PROMPT; an answer that doesn't parse leaves the run unanalyzed with
the reason, an item of the wrong shape is dropped and counted, and an evidence quote that does
not appear in the trajectory (whitespace runs compared as one space) is dropped with its item
and counted, so every quote shown is one the run really contains.
"""

import argparse
import json
import re
import sys
from collections import Counter
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from pathlib import Path

from analysis.trajectory import render_run

CAUSES = ("project", "tool", "instruction", "task", "model")  # also the cheapest-to-fix order
STOPWORDS = frozenset(
    [
        "a",
        "an",
        "the",
        "of",
        "to",
        "in",
        "on",
        "for",
        "and",
        "or",
        "but",
        "is",
        "was",
        "are",
        "be",
        "been",
        "it",
        "its",
        "this",
        "that",
        "with",
        "by",
        "as",
        "at",
        "from",
        "not",
        "no",
        "did",
        "does",
        "do",
        "agent",
        "model",
        "run",
        "file",
        "files",
        "when",
        "which",
    ]
)
KEY_WORDS = 6
EXAMPLES = 2

PROMPT = """You read the trajectory of a coding agent's run below (its prompts, reasoning, tool calls with \
results, and final texts; call labels look like s1.c3 = step 1, call 3). Describe where the agent was \
confused, what it believed that was false, and where it worked around a problem instead of fixing it. \
You describe; you do not grade the run.

Answer with ONE JSON object and nothing else, of this shape:
{"confusions": [{"what": "short description", "cause": "project|tool|instruction|model|task", \
"evidence": "a verbatim quote from the trajectory", "where": "s<step>.c<call> or s<step>", \
"cost": <number of calls or turns spent on it>}],
 "falseBeliefs": [{"belief": "...", "evidence": "a verbatim quote from the trajectory"}],
 "workarounds": [{"what": "...", "instead": "what a root fix would have been"}]}
cause: project = the project's code, setup or docs misled it; tool = a tool or command behaved \
unexpectedly; instruction = a written instruction or the prompt misled it; task = the task was \
ambiguous; model = the agent's own mistake with nothing misleading it.
Quotes must be copied exactly from the trajectory (a short distinctive span). Empty lists are fine.

TRAJECTORY:
"""


@dataclass(frozen=True, slots=True)
class Confusion:
    what: str
    cause: str
    evidence: str
    where: str
    cost: float


@dataclass(frozen=True, slots=True)
class Belief:
    belief: str
    evidence: str


@dataclass(frozen=True, slots=True)
class Workaround:
    what: str
    instead: str


@dataclass(slots=True)
class Answer:
    confusions: list[Confusion] = field(default_factory=list)
    false_beliefs: list[Belief] = field(default_factory=list)
    workarounds: list[Workaround] = field(default_factory=list)
    invalid: int = 0  # items of the wrong shape, dropped
    unquoted: int = 0  # items whose evidence isn't in the trajectory, dropped


def _json_text(text: str) -> str:
    """The answer's JSON object: from its first `{` to its last `}` (models wrap it in fences)."""
    start, end = text.find("{"), text.rfind("}")
    return text[start : end + 1] if 0 <= start < end else text


def _strings(item: object, keys: Sequence[str]) -> dict[str, str] | None:
    if not isinstance(item, dict):
        return None
    got = {k: item.get(k) for k in keys}
    if not all(isinstance(v, str) and v.strip() for v in got.values()):
        return None
    return {k: str(v).strip() for k, v in got.items()}


def _confusion(item: object) -> Confusion | None:
    s = _strings(item, ("what", "cause", "evidence", "where"))
    cost = item.get("cost") if isinstance(item, dict) else None
    if s is None or s["cause"] not in CAUSES:
        return None
    if isinstance(cost, bool) or not isinstance(cost, int | float) or cost < 0:
        return None
    return Confusion(s["what"], s["cause"], s["evidence"], s["where"], float(cost))


def _belief(item: object) -> Belief | None:
    s = _strings(item, ("belief", "evidence"))
    return None if s is None else Belief(s["belief"], s["evidence"])


def _workaround(item: object) -> Workaround | None:
    s = _strings(item, ("what", "instead"))
    return None if s is None else Workaround(s["what"], s["instead"])


def parse_answer(text: str) -> Answer | str:
    """The validated answer, or why it isn't one."""
    try:
        value = json.loads(_json_text(text))
    except ValueError as error:
        return f"not JSON: {error}"
    if not isinstance(value, dict):
        return "not a JSON object"
    lists = {k: value.get(k, []) for k in ("confusions", "falseBeliefs", "workarounds")}
    bad = [k for k, v in lists.items() if not isinstance(v, list)]
    if bad:
        return f"not a list: {', '.join(bad)}"
    confusions = [_confusion(raw) for raw in lists["confusions"]]
    beliefs = [_belief(raw) for raw in lists["falseBeliefs"]]
    workarounds = [_workaround(raw) for raw in lists["workarounds"]]
    kept_c = [c for c in confusions if c is not None]
    kept_b = [b for b in beliefs if b is not None]
    kept_w = [w for w in workarounds if w is not None]
    invalid = len(confusions) + len(beliefs) + len(workarounds) - len(kept_c) - len(kept_b) - len(kept_w)
    return Answer(kept_c, kept_b, kept_w, invalid)


def _squash(text: str) -> str:
    return " ".join(text.split())


def check_quotes(answer: Answer, trajectory: str) -> Answer:
    """`answer` without the items whose evidence isn't in `trajectory`, those counted in `unquoted`."""
    whole = _squash(trajectory)

    def found(quote: str) -> bool:
        q = _squash(quote.strip("\"'“”"))
        return bool(q) and q in whole

    confusions = [c for c in answer.confusions if found(c.evidence)]
    beliefs = [b for b in answer.false_beliefs if found(b.evidence)]
    gone = len(answer.confusions) - len(confusions) + len(answer.false_beliefs) - len(beliefs)
    return Answer(confusions, beliefs, list(answer.workarounds), answer.invalid, answer.unquoted + gone)


def record(run_id: str, answer: Answer | str, meta: Mapping[str, object]) -> dict[str, object]:
    """runs/<id>/analysis.json."""
    base: dict[str, object] = {"id": run_id, **meta}
    if isinstance(answer, str):
        return {**base, "analyzed": False, "reason": answer}
    return {
        **base,
        "analyzed": True,
        "confusions": [
            {"what": c.what, "cause": c.cause, "evidence": c.evidence, "where": c.where, "cost": c.cost}
            for c in answer.confusions
        ],
        "falseBeliefs": [{"belief": b.belief, "evidence": b.evidence} for b in answer.false_beliefs],
        "workarounds": [{"what": w.what, "instead": w.instead} for w in answer.workarounds],
        "droppedInvalid": answer.invalid,
        "droppedUnquoted": answer.unquoted,
    }


def normalize(description: str) -> str:
    """A short key for grouping descriptions: its first content words, lowercased, in sorted order."""
    words = [w.rstrip("s") if len(w) > 3 else w for w in re.findall(r"[a-z0-9]+", description.lower())]
    content = [w for w in words if w not in STOPWORDS][:KEY_WORDS]
    return " ".join(sorted(set(content)))


@dataclass(slots=True)
class Group:
    cause: str
    key: str
    label: str
    runs: list[str] = field(default_factory=list)
    variants: Counter[str] = field(default_factory=Counter)
    tasks: Counter[str] = field(default_factory=Counter)
    cost: float = 0
    examples: list[tuple[str, str]] = field(default_factory=list)  # (run id, quote)


@dataclass(frozen=True, slots=True)
class Analyzed:
    id: str
    variant: str
    task: str
    record: Mapping[str, object]


def group(runs: Sequence[Analyzed]) -> list[Group]:
    """Confusions across runs grouped by cause and normalized description; cheapest to fix first
    (cause in CAUSES order), then by how many runs hit it, then by what it cost."""
    groups: dict[tuple[str, str], Group] = {}
    for run in runs:
        items = run.record.get("confusions")
        for item in items if isinstance(items, list) else []:
            if not isinstance(item, dict):
                continue
            what, cause = str(item.get("what", "")), str(item.get("cause", ""))
            key = (cause, normalize(what))
            g = groups.setdefault(key, Group(cause, key[1], what))
            if run.id not in g.runs:
                g.runs.append(run.id)
                g.variants[run.variant] += 1
                g.tasks[run.task] += 1
            cost = item.get("cost")
            g.cost += cost if isinstance(cost, int | float) else 0
            if len(g.examples) < EXAMPLES and all(r != run.id for r, _ in g.examples):
                g.examples.append((run.id, str(item.get("evidence", ""))))
    rank = {c: i for i, c in enumerate(CAUSES)}
    return sorted(groups.values(), key=lambda g: (rank.get(g.cause, len(CAUSES)), -len(g.runs), -g.cost, g.key))


def _counts(counter: Counter[str]) -> str:
    return ", ".join(f"{k} {n}" for k, n in sorted(counter.items()))


def _quote(text: str) -> str:
    return _squash(text)[:200]


def markdown(runs: Sequence[Analyzed]) -> str:
    """<out>/confusions.md."""
    analyzed = [r for r in runs if r.record.get("analyzed") is True]
    unanalyzed = [r for r in runs if r.record.get("analyzed") is not True]
    dropped = sum(int(str(r.record.get("droppedUnquoted", 0))) for r in analyzed)
    groups = group(analyzed)
    out = [
        "# Confusions",
        "",
        "A model's description of each run's trajectory (tools/bench/analyze.ts). It does not change any "
        "check's result. Grouped by cause and a normalized description, cheapest to fix first "
        f"({' < '.join(CAUSES)}), then by runs.",
        "",
        f"Runs analyzed: {len(analyzed)}; unanalyzed: {len(unanalyzed)}; "
        f"items dropped for quotes not in the trajectory: {dropped}.",
        "",
    ]
    for g in groups:
        out += [
            f"## [{g.cause}] {g.label}",
            "",
            f"- runs: {len(g.runs)} (variants: {_counts(g.variants)}; tasks: {_counts(g.tasks)}); cost: {g.cost:g}",
        ]
        out += [f"- {run_id}: “{_quote(q)}”" for run_id, q in g.examples]
        out.append("")
    recurring = [g for g in groups if len(g.runs) > 1]
    if recurring:
        out += [
            "## Candidate rubric questions",
            "",
            "Findings in more than one run; a judged question could track them:",
            "",
        ]
        out += [f"- [{g.cause}] {g.label} ({len(g.runs)} runs)" for g in recurring]
        out.append("")
    workarounds = [
        (r.id, w)
        for r in analyzed
        if isinstance(items := r.record.get("workarounds"), list)
        for w in items
        if isinstance(w, dict)
    ]
    if workarounds:
        out += ["## Workarounds", ""]
        out += [f"- {run_id}: {w.get('what')} — instead: {w.get('instead')}" for run_id, w in workarounds]
        out.append("")
    if unanalyzed:
        out += ["## Unanalyzed", ""]
        out += [f"- {r.id}: {r.record.get('reason', 'no answer')}" for r in unanalyzed]
        out.append("")
    return "\n".join(out)


def _run_dirs(out: Path, only: Sequence[str] | None) -> list[Path]:
    dirs = sorted(d for d in (out / "runs").iterdir() if (d / "meta.json").is_file())
    if only is None:
        return dirs
    missing = sorted(set(only) - {d.name for d in dirs})
    if missing:
        raise SystemExit(f"no such runs: {', '.join(missing)}")
    return [d for d in dirs if d.name in only]


def _meta(folder: Path) -> tuple[str, str]:
    meta = json.loads((folder / "meta.json").read_text(encoding="utf-8"))
    return str(meta.get("variant", "")), str(meta.get("task", ""))


def render(out: Path, only: Sequence[str] | None) -> list[str]:
    ids = []
    for folder in _run_dirs(out, only):
        text = render_run(folder).text
        (folder / "trajectory.txt").write_text(text, encoding="utf-8")
        (folder / "analysis-prompt.txt").write_text(PROMPT + text, encoding="utf-8")
        ids.append(folder.name)
    return ids


def collect(out: Path) -> str:
    """Validates each run's answer into analysis.json (runs the model was asked about) and writes confusions.md."""
    runs = []
    for folder in _run_dirs(out, None):
        answer_file = folder / "analysis-answer.txt"
        if not answer_file.is_file():
            continue
        asked_file = folder / "analysis-run.json"
        asked = json.loads(asked_file.read_text(encoding="utf-8")) if asked_file.is_file() else {}
        trajectory = (folder / "trajectory.txt").read_text(encoding="utf-8")
        parsed = parse_answer(answer_file.read_text(encoding="utf-8"))
        if isinstance(asked, dict) and asked.get("error"):
            parsed = f"model call failed: {asked['error']}"
        answer = parsed if isinstance(parsed, str) else check_quotes(parsed, trajectory)
        rec = record(folder.name, answer, asked if isinstance(asked, dict) else {})
        (folder / "analysis.json").write_text(json.dumps(rec, indent=2) + "\n", encoding="utf-8")
        variant, task = _meta(folder)
        runs.append(Analyzed(folder.name, variant, task, rec))
    md = markdown(runs)
    (out / "confusions.md").write_text(md, encoding="utf-8")
    return md


def main(argv: Sequence[str]) -> int:
    parser = argparse.ArgumentParser(prog="python -m analysis.confusions", description=__doc__.split("\n")[0])
    parser.add_argument("action", choices=("render", "collect"))
    parser.add_argument("out", type=Path)
    parser.add_argument("--only", help="run ids, separated by commas")
    args = parser.parse_args(argv)
    if args.action == "render":
        only = args.only.split(",") if args.only else None
        print(json.dumps(render(args.out, only)))
    else:
        collect(args.out)
        print(json.dumps({"confusions": str(args.out / "confusions.md")}))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
