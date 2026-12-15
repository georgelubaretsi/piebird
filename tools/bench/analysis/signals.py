"""Signs of confusion in an omp journal, counted (pure, deterministic).

They describe a run; no check reads them, so they never pass or fail it. Counted over the
journal's tool calls in time order (analysis.journal.parse_calls) and their results' text, and
over the reasoning text of assistant messages (`thinking` blocks):

- failed calls: results marked as errors;
- repeated calls: a call identical (name and arguments) to an earlier one;
- reread paths: paths `read` more than once (selectors such as `:10-20` dropped);
- command not found: results saying `command not found`;
- look chars: characters of look-only results (read, grep, find, glob, and bash commands that
  only look: ls, cat, head, tail, rg, grep, find, wc) before the first edit, or before the
  final answer when nothing was edited;
- hedges: hedging and backtracking phrases in the reasoning ("wait", "actually", "hmm", ...).
"""

import json
import re
from collections import Counter
from collections.abc import Iterable, Mapping
from dataclasses import dataclass, field

from analysis.journal import EDITS, READ, SELECTOR, parse_calls

LOOK_TOOLS = frozenset({"read", "grep", "find", "glob"})
LOOK_COMMAND = re.compile(r"^\s*(?:cd\s+\S+\s*&&\s*)?(?:ls|cat|head|tail|rg|grep|find|wc)\b[^;&|>]*$")
NOT_FOUND = re.compile(r"command not found", re.IGNORECASE)
# Phrase → pattern, matched case-insensitively at word starts.
HEDGES: Mapping[str, re.Pattern[str]] = {
    name: re.compile(pattern, re.IGNORECASE)
    for name, pattern in {
        "wait": r"\bwait\b",
        "actually": r"\bactually\b",
        "hmm": r"\bhmm+\b",
        "odd": r"\bodd(?:ly)?\b",
        "not sure": r"\bnot sure\b",
        "unexpected": r"\bunexpected(?:ly)?\b",
        "confus": r"\bconfus\w*",
        "doesn't exist": r"\b(?:doesn't|does not|didn't|did not) exist\b",
        "maybe": r"\bmaybe\b",
    }.items()
}


@dataclass(frozen=True, slots=True)
class Signals:
    failed_calls: int = 0
    repeated_calls: int = 0
    reread_paths: int = 0
    command_not_found: int = 0
    look_chars: int = 0
    hedges: Mapping[str, int] = field(default_factory=dict)  # phrase → count, only those seen

    def to_json(self) -> dict[str, object]:
        return {
            "failedCalls": self.failed_calls,
            "repeatedCalls": self.repeated_calls,
            "rereadPaths": self.reread_paths,
            "commandNotFound": self.command_not_found,
            "lookChars": self.look_chars,
            "hedges": sum(self.hedges.values()),
            "hedgePhrases": dict(self.hedges),
        }


def signals(lines: Iterable[str]) -> Signals:
    """The journal's signals; lines that aren't JSON entries are skipped."""
    lines = list(lines)
    calls = parse_calls(lines)
    entries = [e for e in (_json_object(line) for line in lines) if e is not None]
    results: dict[str, str] = {}
    hedges: Counter[str] = Counter()
    for entry in entries:
        message = entry.get("message")
        if not isinstance(message, dict):
            continue
        if message.get("role") == "toolResult" and isinstance(message.get("toolCallId"), str):
            results[message["toolCallId"]] = _text(message.get("content"), "text")
        elif message.get("role") == "assistant":
            thinking = _text(message.get("content"), "thinking")
            for name, pattern in HEDGES.items():
                hedges[name] += len(pattern.findall(thinking))
    seen: set[str] = set()
    repeated = 0
    reads: Counter[str] = Counter()
    look = 0
    edited = False
    for call in calls:
        key = call.name + json.dumps(call.arguments, sort_keys=True)
        repeated += key in seen
        seen.add(key)
        if call.name == READ:
            reads[SELECTOR.sub("", call.target().strip())] += 1
        edited = edited or call.name in EDITS
        if not edited and _looks(call.name, call.arguments):
            look += len(results.get(call.call_id or "", ""))
    outputs = [results.get(c.call_id or "", "") for c in calls]
    return Signals(
        failed_calls=sum(c.succeeded is False for c in calls),
        repeated_calls=repeated,
        reread_paths=sum(n > 1 for n in reads.values()),
        command_not_found=sum(bool(NOT_FOUND.search(text)) for text in outputs),
        look_chars=look,
        hedges={name: n for name, n in hedges.items() if n},
    )


def _looks(name: str, arguments: Mapping[str, object]) -> bool:
    if name in LOOK_TOOLS:
        return True
    command = arguments.get("command")
    return name == "bash" and isinstance(command, str) and bool(LOOK_COMMAND.match(command))


def _text(content: object, kind: str) -> str:
    """The `kind` blocks' text (`text` or `thinking`) of a message's content, joined."""
    if not isinstance(content, list):
        return ""
    return "\n".join(str(item.get(kind, "")) for item in content if isinstance(item, dict) and item.get("type") == kind)


def _json_object(line: str) -> dict[str, object] | None:
    try:
        value: object = json.loads(line)
    except ValueError:
        return None
    return value if isinstance(value, dict) else None
