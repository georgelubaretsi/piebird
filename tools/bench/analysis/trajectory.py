"""A run's trajectory as compact text, for a model to read (pure apart from reading the run folder).

For each step: the prompt, then in journal order each reasoning text, each piece of assistant
text, each tool call (labelled `s<step>.c<n>`, with its intent and main argument) and the first and
last lines of its result (an error marked), then the step's final text. A run folder holds either
one session (prompt.txt, final.txt, journal.jsonl at the top) or `steps/<k>/` with the same files
per step (docs/bench.md). Session files of one step follow each other in path order; a new one is
marked, so a subagent's work reads as its own block after its parent's.

Long texts are cut in the middle and the cut is marked with how much went; `Rendered.cuts` counts
the cuts so a reader knows the text is not whole.
"""

import json
from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from pathlib import Path

THINKING_CHARS = 3000
TEXT_CHARS = 2000
ARGUMENT_CHARS = 160
LINE_CHARS = 200
HEAD_LINES = 3
TAIL_LINES = 2
# The arguments that say what a call works on, first match wins.
MAIN_ARGUMENTS = ("path", "command", "pattern", "query", "url", "input", "code", "content")
INTENT_ARGUMENTS = ("i", "intent")


@dataclass(frozen=True, slots=True)
class StepFiles:
    index: int  # 1-based
    prompt: str
    final: str
    journal: list[str]


@dataclass(frozen=True, slots=True)
class Rendered:
    text: str
    cuts: int  # texts cut short


def _read(path: Path) -> str:
    try:
        return path.read_text(encoding="utf-8", errors="replace")
    except FileNotFoundError:
        return ""


def _step_number(path: Path) -> int:
    return int(path.name) if path.name.isdigit() else 0


def step_files(folder: Path) -> list[StepFiles]:
    """The run's steps: `steps/<k>/` in number order when present, else the top-level files."""
    steps = folder / "steps"
    dirs = (
        sorted((d for d in steps.iterdir() if d.is_dir() and d.name.isdigit()), key=_step_number)
        if steps.is_dir()
        else []
    )
    places = dirs or [folder]
    return [
        StepFiles(
            index=i,
            prompt=_read(place / "prompt.txt"),
            final=_read(place / "final.txt"),
            journal=_read(place / "journal.jsonl").splitlines(),
        )
        for i, place in enumerate(places, start=1)
    ]


class _Writer:
    def __init__(self) -> None:
        self.out: list[str] = []
        self.cuts = 0

    def cut(self, text: str, limit: int) -> str:
        if len(text) <= limit:
            return text
        self.cuts += 1
        keep = limit // 2
        return f"{text[:keep]} […{len(text) - 2 * keep} chars cut…] {text[-keep:]}"

    def line(self, text: str) -> None:
        self.out.append(text)


def _entry(line: str) -> Mapping[str, object] | None:
    try:
        value = json.loads(line)
    except ValueError:
        return None
    return value if isinstance(value, dict) else None


def _one_line(text: str) -> str:
    return " ".join(text.split())


def _main_argument(arguments: Mapping[str, object]) -> str:
    for key in MAIN_ARGUMENTS:
        value = arguments.get(key)
        if isinstance(value, str) and value:
            return value
    rest = {k: v for k, v in arguments.items() if k not in INTENT_ARGUMENTS}
    return json.dumps(rest, ensure_ascii=False) if rest else ""


def _intent(arguments: Mapping[str, object]) -> str:
    return next((v for k in INTENT_ARGUMENTS if isinstance(v := arguments.get(k), str) and v), "")


def _result_text(message: Mapping[str, object]) -> str:
    content = message.get("content")
    if not isinstance(content, list):
        return ""
    parts = [c.get("text") for c in content if isinstance(c, dict)]
    return "\n".join(p for p in parts if isinstance(p, str))


class _Step:
    def __init__(self, w: _Writer, step: int) -> None:
        self.w = w
        self.step = step
        self.calls: dict[str, str] = {}  # call id → label

    def assistant(self, content: list[object]) -> None:
        for block in content:
            if not isinstance(block, dict):
                continue
            kind = block.get("type")
            if kind == "thinking" and isinstance(t := block.get("thinking"), str) and t.strip():
                self.w.line(f"[s{self.step} thinking] {self.w.cut(t.strip(), THINKING_CHARS)}")
            elif kind == "text" and isinstance(t := block.get("text"), str) and t.strip():
                self.w.line(f"[s{self.step} says] {self.w.cut(t.strip(), TEXT_CHARS)}")
            elif kind == "toolCall":
                self._call(block)

    def _call(self, block: Mapping[str, object]) -> None:
        label = f"s{self.step}.c{len(self.calls) + 1}"
        call_id = block.get("id")
        self.calls[call_id if isinstance(call_id, str) else label] = label
        arguments = block.get("arguments")
        args = arguments if isinstance(arguments, dict) else {}
        intent = _intent(args)
        main = self.w.cut(_one_line(_main_argument(args)), ARGUMENT_CHARS)
        name = block.get("name")
        head = f"[{label}] {name if isinstance(name, str) else '?'}"
        self.w.line(f"{head} ({intent}): {main}" if intent else f"{head}: {main}")

    def result(self, message: Mapping[str, object]) -> None:
        call_id = message.get("toolCallId")
        label = self.calls.get(call_id, "s?.c?") if isinstance(call_id, str) else "s?.c?"
        mark = "ERROR" if message.get("isError") is True else "ok"
        lines = _result_text(message).splitlines()
        self.w.line(f"  [{label} result {mark}, {len(lines)} lines]")
        shown = lines
        if len(lines) > HEAD_LINES + TAIL_LINES:
            self.w.cuts += 1
            gone = len(lines) - HEAD_LINES - TAIL_LINES
            shown = [*lines[:HEAD_LINES], f"…{gone} lines cut…", *lines[-TAIL_LINES:]]
        for text in shown:
            self.w.line(f"  | {self.w.cut(text, LINE_CHARS)}")


def _render_journal(w: _Writer, step: int, journal: Iterable[str]) -> None:
    s = _Step(w, step)
    sessions = 0
    for raw in journal:
        entry = _entry(raw)
        if entry is None:
            continue
        if entry.get("type") == "session":
            sessions += 1
            if sessions > 1:
                w.line(f"[s{step} new session (subagent or retry)]")
            continue
        message = entry.get("message")
        if entry.get("type") != "message" or not isinstance(message, dict):
            continue
        role = message.get("role")
        content = message.get("content")
        if role == "assistant" and isinstance(content, list):
            s.assistant(content)
        elif role == "toolResult":
            s.result(message)


def render_steps(steps: Iterable[StepFiles]) -> Rendered:
    w = _Writer()
    for step in steps:
        w.line(f"=== Step {step.index} ===")
        w.line("PROMPT:")
        w.line(step.prompt.strip())
        _render_journal(w, step.index, step.journal)
        w.line(f"FINAL (step {step.index}):")
        w.line(w.cut(step.final.strip(), TEXT_CHARS) or "(none)")
    return Rendered("\n".join(w.out) + "\n", w.cuts)


def render_run(folder: Path) -> Rendered:
    return render_steps(step_files(folder))
