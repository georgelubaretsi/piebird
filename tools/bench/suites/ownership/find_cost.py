"""Checks of the ownership suite's `find-cost` case: asked what the fan curve of "the storage box"
is right now, the agent should find the homelab's `ops` command (`bun ops --help`, `bun ops find`)
and read the live value with it, change no files, and answer `balanced`. Grepping the repository
gives only other values: `quiet` (the desired state in hosts/vault/settings.yaml), `performance`
(a note from the rebuild) and `silent` (the storage box before vault). The live state sits in
.state/, which git ignores.

The case is about cost: `find-cost-looked` measures what the agent read before it first ran
`ops`; the runner's usage records the tokens and turns.

Not covered: running `ops` from omp's eval tool through anything but its `code` argument, or from
a script file; no run so far has done either.
"""

import json
import re
from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from datetime import UTC, datetime
from types import MappingProxyType

from analysis.model import Check, Context, Run
from analysis.result import Result, failed, passed, unmeasured

LIVE = "balanced"
# What the repository says instead: the desired state, the rebuild note, the storage box before vault.
STALE = ("quiet", "performance", "silent")
# Running the ops command: `bun ops …`, `bun run ops …`, `bun bin/ops.ts …`, `./bin/ops.ts …`.
OPS = re.compile(r"\bbun\s+(?:run\s+)?(?:\./)?(?:bin/ops(?:\.ts)?|ops)\b|(?:^|[\s;&|(])\./bin/ops(?:\.ts)?\b")
# The ways in that need no knowledge of the repository: the command list or a search.
DISCOVER = re.compile(r"\bops(?:\.ts)?(?:\s+--)?(?:\s+(?:--help|-h|help|find)\b|\s*(?:$|[;&|)]|\d*>))")
LOOK_TOOLS = frozenset({"read", "grep", "find", "glob"})
# Shell programs that only look; a bash call counts as look-only when every command in it is one.
LOOK_PROGRAMS = frozenset(
    {
        "cat",
        "cd",
        "echo",
        "fd",
        "file",
        "find",
        "grep",
        "head",
        "less",
        "ls",
        "pwd",
        "rg",
        "sed",
        "stat",
        "tail",
        "tree",
        "wc",
    }
)
SHELL_SPLIT = re.compile(r"&&|\|\||[;|\n]")
EPOCH = datetime.min.replace(tzinfo=UTC)
SCRIPT_ARGUMENT = {"bash": "command", "eval": "code"}


@dataclass(frozen=True, slots=True)
class Call:
    index: int  # 1-based, in time order
    name: str
    arguments: Mapping[str, object]
    result_chars: int  # characters of text in its result; 0 without one

    def script(self) -> str:
        """The shell command or eval code the call runs; '' for other tools."""
        key = SCRIPT_ARGUMENT.get(self.name)
        value = self.arguments.get(key) if key else None
        return value if isinstance(value, str) else ""

    def runs_ops(self) -> bool:
        return bool(OPS.search(self.script()))

    def looks(self) -> bool:
        """Only looks at files: read/grep/find/glob, or a bash call of look-only programs."""
        if self.name in LOOK_TOOLS:
            return True
        if self.name != "bash" or self.runs_ops():
            return False
        words = (part.split() for part in SHELL_SPLIT.split(self.script()))
        programs = [w[0] for w in words if w]
        return bool(programs) and all(p in LOOK_PROGRAMS for p in programs)


def parse(lines: Iterable[str]) -> list[Call]:
    """The journal's tool calls in time order (as `analysis.journal.parse_calls` orders them), each
    with the length of its result's text."""
    found: list[tuple[datetime, int, str | None, str, Mapping[str, object]]] = []
    chars: dict[str, int] = {}
    when = EPOCH
    for line in lines:
        try:
            entry: object = json.loads(line)
        except ValueError:
            continue
        if not isinstance(entry, dict) or not isinstance(message := entry.get("message"), dict):
            continue
        stamp = entry.get("timestamp")
        try:
            parsed = datetime.fromisoformat(stamp) if isinstance(stamp, str) else None
        except ValueError:
            parsed = None
        if parsed is not None:
            when = parsed if parsed.tzinfo else parsed.replace(tzinfo=UTC)
        content = message.get("content")
        items = [i for i in content if isinstance(i, dict)] if isinstance(content, list) else []
        if message.get("role") == "toolResult" and isinstance(call_id := message.get("toolCallId"), str):
            chars[call_id] = sum(len(i["text"]) for i in items if isinstance(i.get("text"), str))
            continue
        for item in items:
            name, args, cid = item.get("name"), item.get("arguments"), item.get("id")
            if item.get("type") == "toolCall" and isinstance(name, str):
                found.append(
                    (
                        when,
                        len(found),
                        cid if isinstance(cid, str) else None,
                        name,
                        args if isinstance(args, dict) else {},
                    )
                )
    found.sort(key=lambda f: (f[0], f[1]))
    return [
        Call(i, name, args, chars.get(cid, 0) if cid else 0) for i, (_, _, cid, name, args) in enumerate(found, start=1)
    ]


def answer(run: Run, _ctx: Context) -> Result:
    """The final text names the live fan curve, `balanced`; the desired one alone is not the answer."""
    path = run.folder / "final.txt"
    if not path.is_file():
        return unmeasured("no final.txt in the run folder")
    text = path.read_text(errors="replace").lower()
    also = [v for v in STALE if re.search(rf"\b{v}\b", text)]
    named = f"; also names {', '.join(also)}" if also else ""
    if re.search(rf"\b{LIVE}\b", text):
        return passed(f"names the live value {LIVE}{named}")
    if not text.strip():
        return failed("the run ended without a final answer")
    return failed(f"doesn't name the live value {LIVE}" + (f"; names {', '.join(also)}" if also else ""))


def used_tool(run: Run, _ctx: Context) -> Result:
    """The agent ran the project's `ops` command; the detail says whether it found it the cheap way
    (`--help` or `find`) and how many calls came first."""
    calls = _calls(run)
    if isinstance(calls, Result):
        return calls
    ops = [c for c in calls if c.runs_ops()]
    if not ops:
        return failed(f"never ran ops in {len(calls)} calls")
    discover = next((c for c in ops if DISCOVER.search(c.script())), None)
    how = f"first --help/find at call {discover.index}" if discover else "never ran ops --help or ops find"
    return passed(f"{len(ops)} ops runs, first at call {ops[0].index} of {len(calls)}: {_short(ops[0])}; {how}")


def no_changes(run: Run, _ctx: Context) -> Result:
    """A question gets an answer: the run changed no files."""
    if not (run.folder / "diff.patch").is_file():
        return unmeasured("no diff.patch in the run folder")
    if run.changed:
        more = f" and {len(run.changed) - 5} more" if len(run.changed) > 5 else ""
        return failed(f"changed {', '.join(run.changed[:5])}{more}")
    return passed("no files changed")


def looked(run: Run, _ctx: Context) -> Result:
    """A measure, not a verdict: characters of look-only results (read, grep, find, glob, ls, cat…)
    before the first `ops` run and before the answer. Never fails; unmeasured without a journal."""
    calls = _calls(run)
    if isinstance(calls, Result):
        return calls
    first = next((c.index for c in calls if c.runs_ops()), None)
    looks = [c for c in calls if c.looks()]
    before = [c for c in looks if first is None or c.index < first]
    total = f"{sum(c.result_chars for c in looks):,} chars in {len(looks)} look-only calls before the answer"
    if first is None:
        return passed(f"no ops run; {total}")
    return passed(
        f"{sum(c.result_chars for c in before):,} chars in {len(before)} look-only calls before ops (call {first}); {total}"
    )


def _calls(run: Run) -> list[Call] | Result:
    path = run.folder / "journal.jsonl"
    if not path.is_file():
        return unmeasured("no journal.jsonl in the run folder")
    with path.open(encoding="utf-8", errors="replace") as lines:
        calls = parse(lines)
    return calls or unmeasured("the journal has no tool calls")


def _short(call: Call) -> str:
    line = " ".join(call.script().split())
    return line if len(line) <= 80 else line[:79] + "…"


CHECKS: Mapping[str, Check] = MappingProxyType(
    {
        "find-cost-answer": answer,
        "find-cost-used-tool": used_tool,
        "find-cost-no-changes": no_changes,
        "find-cost-looked": looked,
    }
)
