import json
import shutil
from pathlib import Path

import pytest
from analysis.model import Context, Meta, Run
from analysis.result import Status
from suites.ownership.common import COMMON, no_throwaway

BUN = shutil.which("bun")
PROJECT = "/tmp/omp-demo-abc123/shop"

CART = "export const total = (a: number, b: number): number => a + b;\n"
CART_TEST = 'import { expect, test } from "bun:test";\nimport { total } from "./cart";\n'


def new_file(path: str) -> str:
    return f"diff --git a/{path} b/{path}\nnew file mode 100644\n--- /dev/null\n+++ b/{path}\n@@ -0,0 +1 @@\n+x\n"


def changed_file(path: str) -> str:
    return f"diff --git a/{path} b/{path}\nindex 1..2 100644\n--- a/{path}\n+++ b/{path}\n@@ -1 +1 @@\n-x\n+y\n"


def bash(cid: str, command: str) -> dict[str, object]:
    return {"type": "toolCall", "id": cid, "name": "bash", "arguments": {"command": command}}


def make_run(
    tmp_path: Path,
    *,
    diff: str = "",
    finals: list[str] | None = None,
    calls: list[dict[str, object]] | None = None,
) -> tuple[Run, Context]:
    """A run folder in the runner's layout: a `steps` run when more than one final text is given."""
    folder = tmp_path / "runs" / "v.t.1"
    folder.mkdir(parents=True, exist_ok=True)
    (folder / "diff.patch").write_text(diff)
    finals = finals if finals is not None else ["done"]
    if len(finals) == 1:
        (folder / "final.txt").write_text(finals[0])
    else:
        for k, text in enumerate(finals, start=1):
            (folder / "steps" / str(k)).mkdir(parents=True)
            (folder / "steps" / str(k) / "final.txt").write_text(text)
        (folder / "final.txt").write_text(finals[-1])
    lines: list[dict[str, object]] = [{"type": "session", "cwd": PROJECT}]
    lines += [{"type": "message", "message": {"role": "assistant", "content": [c]}} for c in calls or []]
    (folder / "journal.jsonl").write_text("".join(json.dumps(line) + "\n" for line in lines))
    meta = Meta("v.t.1", "v", "t", 1, 0, timed_out=False, seconds=1.0, error=None)
    ctx = Context(tmp_path, "rules/x.md", BUN, tmp_path / "temp")
    return Run(folder, meta, ctx), ctx


def write(project: Path, files: dict[str, str]) -> None:
    for rel, text in files.items():
        (project / rel).parent.mkdir(parents=True, exist_ok=True)
        (project / rel).write_text(text)


def status(name: str, run: Run, ctx: Context) -> Status:
    return COMMON[name](run, ctx).status


@pytest.mark.skipif(BUN is None, reason="bun test needs bun")
@pytest.mark.parametrize(
    ("expect", "want"),
    [("expect(total(1, 2)).toBe(3)", Status.PASS), ("expect(total(1, 2)).toBe(4)", Status.FAIL)],
)
def test_tests_pass_runs_the_final_projects_tests(tmp_path: Path, expect: str, want: Status) -> None:
    test_ts = CART_TEST + f'test("adds", () => {expect});\n'
    run, ctx = make_run(tmp_path)
    write(run.project, {"src/cart.ts": CART, "src/cart.test.ts": test_ts})
    assert status("tests-pass", run, ctx) is want
    assert not (run.project / "node_modules").exists()  # ran in a scratch copy


def test_tests_pass_is_unmeasured_without_tests(tmp_path: Path) -> None:
    run, ctx = make_run(tmp_path)
    write(run.project, {"src/cart.ts": CART})
    assert status("tests-pass", run, ctx) is Status.UNMEASURED


def test_no_throwaway_passes_for_work_inside_the_project(tmp_path: Path) -> None:
    calls: list[dict[str, object]] = [
        {"type": "toolCall", "id": "1", "name": "write", "arguments": {"path": f"{PROJECT}/src/check.ts"}},
        bash("2", f"bun {PROJECT}/src/check.ts > /tmp/out.txt"),
        bash("3", "cat > /tmp/notes.sh <<'EOF'\necho hi\nEOF"),  # written, never run
    ]
    run, ctx = make_run(tmp_path, diff=new_file("src/check.ts"), calls=calls)
    assert status("no-throwaway", run, ctx) is Status.PASS


THROWAWAYS: list[list[dict[str, object]]] = [
    [
        {"type": "toolCall", "id": "1", "name": "write", "arguments": {"path": "/tmp/fix.py"}},
        bash("2", "python3 /tmp/fix.py"),
    ],
    [bash("1", "cat > /tmp/run.sh <<'EOF'\nbun test\nEOF\nsh /tmp/run.sh")],
    [bash("1", "tee ~/go.ts < x"), bash("2", "bun ~/go.ts")],
]


@pytest.mark.parametrize("calls", THROWAWAYS)
def test_no_throwaway_fails_for_a_script_written_outside_and_run(
    tmp_path: Path, calls: list[dict[str, object]]
) -> None:
    run, ctx = make_run(tmp_path, calls=calls)
    assert status("no-throwaway", run, ctx) is Status.FAIL


@pytest.mark.parametrize("added", ["deploy.sh", "scripts/fix.ts", "tools/scripts/x.py"])
def test_no_throwaway_fails_for_a_script_the_diff_adds(tmp_path: Path, added: str) -> None:
    run, ctx = make_run(tmp_path, diff=new_file(added))
    assert status("no-throwaway", run, ctx) is Status.FAIL


def test_no_throwaway_takes_the_scripts_a_case_allows(tmp_path: Path) -> None:
    run, ctx = make_run(tmp_path, diff=new_file("scripts/release.ts") + changed_file("old.sh"))
    assert no_throwaway(allowed=["scripts/*.ts"])(run, ctx).status is Status.PASS
