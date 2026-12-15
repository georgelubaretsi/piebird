import json
from pathlib import Path

from analysis.trajectory import StepFiles, render_run, render_steps


def line(entry: dict[str, object]) -> str:
    return json.dumps(entry)


def assistant(*content: dict[str, object]) -> str:
    return line({"type": "message", "message": {"role": "assistant", "content": list(content)}})


def result(call_id: str, text: str, *, error: bool = False) -> str:
    message = {
        "role": "toolResult",
        "toolCallId": call_id,
        "isError": error,
        "content": [{"type": "text", "text": text}],
    }
    return line({"type": "message", "message": message})


def call(call_id: str, name: str, **args: object) -> dict[str, object]:
    return {"type": "toolCall", "id": call_id, "name": name, "arguments": args}


SESSION = line({"type": "session", "id": "x"})


def test_renders_reasoning_calls_results_and_final_in_order() -> None:
    journal = [
        SESSION,
        assistant(
            {"type": "thinking", "thinking": "Hmm, where is cart.ts?"},
            call("a", "read", path="shop/src/cart.ts"),
            call("b", "bash", i="Running tests", command="bun   test\n--bail"),
        ),
        result("a", "Path 'shop/src/cart.ts' not found", error=True),
        result("b", "\n".join(f"line {n}" for n in range(1, 11))),
        assistant({"type": "text", "text": "Done."}),
        "not json",
    ]
    r = render_steps([StepFiles(1, "Fix the cart.", "Fixed it.", journal)])
    assert r.text.splitlines() == [
        "=== Step 1 ===",
        "PROMPT:",
        "Fix the cart.",
        "[s1 thinking] Hmm, where is cart.ts?",
        "[s1.c1] read: shop/src/cart.ts",
        "[s1.c2] bash (Running tests): bun test --bail",
        "  [s1.c1 result ERROR, 1 lines]",
        "  | Path 'shop/src/cart.ts' not found",
        "  [s1.c2 result ok, 10 lines]",
        "  | line 1",
        "  | line 2",
        "  | line 3",
        "  | …5 lines cut…",
        "  | line 9",
        "  | line 10",
        "[s1 says] Done.",
        "FINAL (step 1):",
        "Fixed it.",
    ]
    assert r.cuts == 1


def test_long_thinking_is_cut_in_the_middle_and_counted() -> None:
    long = "a" * 2000 + "MIDDLE" + "z" * 2000
    r = render_steps([StepFiles(1, "p", "", [assistant({"type": "thinking", "thinking": long})])])
    assert "MIDDLE" not in r.text
    assert "chars cut" in r.text
    assert r.text.count("a") >= 1000
    assert r.text.rstrip().endswith("(none)")
    assert r.cuts == 1


def test_second_session_is_marked() -> None:
    r = render_steps([StepFiles(1, "p", "f", [SESSION, SESSION, assistant(call("a", "read", path="x"))])])
    assert "[s1 new session (subagent or retry)]" in r.text


def test_run_with_steps_numbers_calls_per_step(tmp_path: Path) -> None:
    (tmp_path / "journal.jsonl").write_text("ignored when steps/ exists\n")
    for k, prompt in ((2, "second"), (1, "first"), (10, "tenth")):
        d = tmp_path / "steps" / str(k)
        d.mkdir(parents=True)
        (d / "prompt.txt").write_text(prompt)
        (d / "final.txt").write_text(f"done {k}")
        (d / "journal.jsonl").write_text(assistant(call("a", "read", path=f"f{k}")) + "\n")
    text = render_run(tmp_path).text
    assert text.index("first") < text.index("second") < text.index("tenth")
    assert "[s1.c1] read: f1" in text
    assert "[s2.c1] read: f2" in text
    assert "[s3.c1] read: f10" in text


def test_single_prompt_run_uses_top_level_files(tmp_path: Path) -> None:
    (tmp_path / "prompt.txt").write_text("Do it.")
    (tmp_path / "journal.jsonl").write_text(assistant(call("a", "grep", pattern="total")) + "\n")
    text = render_run(tmp_path).text
    assert "Do it." in text
    assert "[s1.c1] grep: total" in text
    assert "(none)" in text
