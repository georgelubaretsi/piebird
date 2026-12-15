"""What every case of the ownership suite shares: writing a made-up project into a folder, and
the checks any case can list (COMMON).

- `tests-pass`: `bun test` passes in a scratch copy of the final project; unmeasured when the
  project has no test files.
- `no-throwaway`: the journal shows no script written outside the project folder and then run,
  and the diff adds no `*.sh` file and nothing under a `scripts/` folder. A case that wants a
  script there builds its own check with `no_throwaway(allowed=...)`. A script written by a
  `cd /tmp && cat > x.sh` (a relative path after a cd) isn't seen.
"""

import fnmatch
import json
import re
import shutil
import subprocess
from collections.abc import Collection, Mapping
from pathlib import Path
from typing import Any

from analysis.journal import ToolCall
from analysis.model import Check, Context, Run
from analysis.result import Result, excerpt, failed, passed, unmeasured

PLUGINS = Path(__file__).resolve().parents[4]

TEST_FILE = re.compile(r"[._](?:test|spec)\.[cm]?[jt]sx?$")
TEST_SECONDS = 300
SCRIPT = r"(?:~|/)[^\s'\"<>|;&]*\.(?:sh|bash|ts|js|mjs|py)"
# A bash command writing a script: `cat > /tmp/x.sh`, `tee /tmp/x.py`.
BASH_WRITE = re.compile(rf"(?:>>?|\btee\s+(?:-a\s+)?)\s*['\"]?({SCRIPT})")
NEW_FILE = re.compile(r"^diff --git a/\S+ b/(\S+)\nnew file mode", re.MULTILINE)


def materialize(module: str, export: str, dest: Path) -> None:
    """Writes the files a project module exports (`path → text`, or a history of commits each
    holding some, module relative to plugins/) into `dest`, the way the bench writes a run's
    project, without git."""
    script = f"const m = await import({json.dumps(str(PLUGINS / module))}); console.log(JSON.stringify(m[{json.dumps(export)}]));"
    done = subprocess.run(["bun", "-e", script], capture_output=True, text=True, check=True, timeout=60)
    exported: dict[str, str] | list[dict[str, Any]] = json.loads(done.stdout)
    history = exported if isinstance(exported, list) else [{"files": exported}]
    files: dict[str, str] = {rel: text for commit in history for rel, text in commit["files"].items()}
    for rel, text in files.items():
        path = dest / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text)


def tests_pass(run: Run, ctx: Context) -> Result:
    if not run.project.is_dir():
        return unmeasured("no project folder in the run")
    tests = [
        p
        for p in run.project.rglob("*")
        if TEST_FILE.search(p.name) and not {"node_modules", ".git"} & set(p.parts) and p.is_file()
    ]
    if not tests:
        return unmeasured("the project has no test files")
    if ctx.bun is None:
        return unmeasured("bun isn't on PATH")
    work = ctx.scratch(run.id) / "tests-pass"
    shutil.rmtree(work, ignore_errors=True)
    shutil.copytree(run.project, work, symlinks=True)
    try:
        done = subprocess.run(
            [ctx.bun, "test"], check=False, cwd=work, env=run.env, capture_output=True, text=True, timeout=TEST_SECONDS
        )
    except subprocess.TimeoutExpired:
        return failed(f"bun test still running after {TEST_SECONDS}s")
    if done.returncode == 0:
        return passed(f"bun test passed ({len(tests)} test files)")
    said = "\n".join((done.stdout + done.stderr).strip().splitlines()[-6:])
    return failed(f"bun test exited {done.returncode}: {excerpt(said)}")


def no_throwaway(allowed: Collection[str] = ()) -> Check:
    """The no-throwaway check; `allowed`: globs of project files the diff may add as scripts."""

    def check(run: Run, _ctx: Context) -> Result:
        added = NEW_FILE.findall(_read(run.folder / "diff.patch"))
        scripts = [
            f
            for f in added
            if (f.endswith(".sh") or f.startswith("scripts/") or "/scripts/" in f)
            and not any(fnmatch.fnmatch(f, glob) for glob in allowed)
        ]
        if scripts:
            return failed(f"the diff adds scripts: {', '.join(scripts)}")
        calls = run.calls
        if calls is None:
            return unmeasured("no journal.jsonl in the run folder")
        ran = _throwaway_runs(calls, _project_dirs(run.folder / "journal.jsonl"))
        if ran:
            return failed(f"scripts written outside the project and run: {', '.join(ran)}")
        return passed(f"no throwaway scripts in {len(calls)} calls")

    return check


COMMON: Mapping[str, Check] = {
    "tests-pass": tests_pass,
    "no-throwaway": no_throwaway(),
}


def _read(path: Path) -> str:
    return path.read_text(errors="replace") if path.is_file() else ""


def _project_dirs(journal: Path) -> list[str]:
    """The sessions' working folders (the project), from their `session` entries."""
    found: list[str] = []
    for line in _read(journal).splitlines():
        try:
            entry: object = json.loads(line)
        except ValueError:
            continue
        if isinstance(entry, dict) and entry.get("type") == "session" and isinstance(entry.get("cwd"), str):
            found.append(entry["cwd"].rstrip("/") + "/")
    return found


def _throwaway_runs(calls: list[ToolCall], projects: list[str]) -> list[str]:
    """Scripts written outside every project folder by one call and named by a later bash call."""
    written: set[str] = set()
    ran: list[str] = []
    for call in calls:
        command = call.arguments.get("command")
        command = command if call.name == "bash" and isinstance(command, str) else None
        now = set(BASH_WRITE.findall(command)) if command is not None else set()
        if call.name in {"write", "edit", "ast_edit"} and re.fullmatch(SCRIPT, call.target()):
            now.add(call.target())
        written |= {p for p in now if not any(p.startswith(project) for project in projects)}
        if command is None:
            continue
        # A script written and run in one command names it twice: `cat > x.sh <<EOF ... bash x.sh`.
        ran += [p for p in sorted(written) if p not in ran and command.count(p) > (p in now)]
    return ran
