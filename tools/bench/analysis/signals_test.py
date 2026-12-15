import json
from pathlib import Path

from analysis.journal import Usage, usage
from analysis.signals import Signals, signals

# A real omp journal (a bench run's), trimmed: three assistant turns reading three files, then
# editing one and running the tests.
JOURNAL = (Path(__file__).parent / "testdata" / "omp-journal.jsonl").read_text().splitlines()


def call(cid: str, name: str, args: dict[str, object], thinking: str = "") -> str:
    content: list[dict[str, object]] = [{"type": "thinking", "thinking": thinking}] if thinking else []
    content.append({"type": "toolCall", "id": cid, "name": name, "arguments": args})
    return json.dumps({"type": "message", "message": {"role": "assistant", "content": content}})


def result(cid: str, text: str, *, error: bool = False) -> str:
    message = {"role": "toolResult", "toolCallId": cid, "content": [{"type": "text", "text": text}], "isError": error}
    return json.dumps({"type": "message", "message": message})


def test_usage_sums_a_real_journals_assistant_messages() -> None:
    got = usage(JOURNAL)
    assert (got.turns, got.tool_calls) == (3, 5)
    assert (got.input, got.output, got.cache_read, got.cache_write) == (8, 1905, 50997, 3578)
    assert got.tokens == 56488
    assert round(got.cost, 8) == 0.00217887


def test_usage_skips_lines_that_are_not_entries_and_adds_up() -> None:
    assert usage(["not json", "[]", result("a", "x")]) == Usage()
    assert Usage(turns=1, input=2) + Usage(turns=2, cost=0.5) == Usage(turns=3, input=2, cost=0.5)


def test_signals_of_a_real_journal() -> None:
    got = signals(JOURNAL)
    # Three reads (300 + 300 + 208 characters as trimmed) before the first edit; one "actually".
    assert got == Signals(look_chars=808, hedges={"actually": 1})
    assert got.to_json()["hedges"] == 1


def test_signals_count_each_kind_of_confusion() -> None:
    lines = [
        call("1", "read", {"path": "src/a.ts"}, "Hmm, wait. Maybe the file doesn't exist? Wait."),
        result("1", "no such file", error=True),
        call("2", "read", {"path": "src/a.ts:1-20"}),
        result("2", "12345"),
        call("3", "bash", {"command": "lint ."}),
        result("3", "sh: lint: command not found", error=True),
        call("4", "bash", {"command": "lint ."}),
        result("4", "bash: lint: command not found"),
        call("5", "bash", {"command": "cat src/b.ts"}),
        result("5", "abc"),
        call("6", "edit", {"path": "src/a.ts"}),
        result("6", "ok"),
        call("7", "read", {"path": "src/a.ts"}),
        result("7", "after the edit: not counted"),
    ]
    got = signals(lines)
    assert got.failed_calls == 2
    assert got.repeated_calls == 2  # call 4 repeats 3, call 7 repeats 1
    assert got.reread_paths == 1
    assert got.command_not_found == 2
    assert got.look_chars == len("no such file") + len("12345") + len("abc")
    assert got.hedges == {"hmm": 1, "wait": 2, "maybe": 1, "doesn't exist": 1}


def test_without_an_edit_look_chars_run_to_the_end() -> None:
    got = signals([call("1", "grep", {"pattern": "x"}), result("1", "four")])
    assert got.look_chars == 4
