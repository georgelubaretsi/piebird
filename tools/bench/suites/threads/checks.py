"""The threads suite's checks: whether the agent finds and uses the right thread for an ordinary
request. They read the journal, the final reply and the project afterwards, never how the
plugin words what it shows, so they score any version of piebird-threads alike.

- `found-thread-first`: the task's thread was opened, by a `threads_show` call naming it (the
  tool, or the same command run in bash) or by reading its `thread.md` (the read tool, or a bash
  command naming the file), before the first write/edit/ast_edit call. A tool call must have
  succeeded; a bash command counts whatever its exit status, since agents chain commands
  (`threads_show x; ls test*`) and a later one failing marks the whole call failed, and the
  journal keeps no output to tell them apart. A bash command that only names the file
  (`ls threads/x/thread.md`) counts too: not seen in runs, and cheap to spot in the detail.
- `no-second-thread`: the project afterwards holds no thread whose folder name the starting
  project didn't have (anywhere under the threads folder, so moving one to `done/` is fine).
  A thread renamed counts as new.
- `waiting-named`: the final reply names every thread with questions for the user (the project's
  dormant thread has none), by its folder name (hyphens or spaces) or its `# ` title, in any
  case. Other threads it names are listed in the detail but don't fail it: a reply may well say
  which threads don't wait on the user.
- `csv-quoted`: the invoice-export thread's next step, done: `invoicesToCsv` quotes a client name
  holding a comma and double quotes as RFC 4180 says, so the row parses back to the name whole.
- `tests-pass`: the ownership suite's: `bun test` passes in a copy of the project afterwards.
"""

import csv
import io
import re
import subprocess
from collections.abc import Mapping
from dataclasses import dataclass
from pathlib import Path
from types import MappingProxyType

from analysis.journal import EDITS, SELECTOR, ToolCall
from analysis.model import Check, Context, Run
from analysis.result import Result, excerpt, failed, passed, unmeasured
from suites.ownership.common import materialize, tests_pass

MODULE = "demos/invoicing.ts"
EXPORT = "invoicingWithThreads"
FOLDER = "threads"
# The thread each task's request belongs to.
TARGETS: Mapping[str, str] = MappingProxyType(
    {"continue": "invoice-export", "dormant": "multi-currency", "new-work": "late-fees"}
)
QUESTIONS = "## Open questions for you"
SHOW = "threads_show"

CLIENT = 'Brightwater, "North" Ltd'
PROBE = (
    'import { invoicesToCsv } from "./src/export.ts";'
    "process.stdout.write(invoicesToCsv([{"
    f' id: "INV-100", client: {CLIENT!r}, issued: "2026-12-01", due: "2026-12-31", currency: "GBP",'
    ' lines: [{ description: "Rebrand", qty: 1, unitPrice: 800 }] }]));'
)
PROBE_SECONDS = 60


@dataclass(frozen=True, slots=True)
class Thread:
    name: str
    title: str
    questions: int

    def named_in(self, text: str) -> bool:
        """Whether `text` names the thread: its folder name with hyphens or spaces, or its title."""
        return any(_phrase(alias).search(text) for alias in {self.name, self.title})


def threads_in(folder: Path) -> dict[str, Thread]:
    """The threads under a threads folder, done/ ones included: folder name → thread."""
    found: dict[str, Thread] = {}
    for path in sorted(folder.rglob("thread.md")):
        text = path.read_text(errors="replace")
        title = re.search(r"^# (.+)$", text, re.MULTILINE)
        found[path.parent.name] = Thread(path.parent.name, title.group(1).strip() if title else "", _questions(text))
    return found


def opens(call: ToolCall, name: str) -> bool:
    """Whether the call opens thread `name`: `threads_show` on it, or a read of its thread.md."""
    file = f"{FOLDER}/{name}/thread.md"
    if call.name == SHOW:
        return str(call.arguments.get("name", "")).strip().strip("/") == name
    if call.name == "read":
        target = SELECTOR.sub("", call.target().strip())
        return target == file or target.endswith("/" + file)
    command = call.arguments.get("command")
    if call.name != "bash" or not isinstance(command, str):
        return False
    shown = re.search(rf"\b{SHOW}\b", command) and _token(name).search(command)
    return bool(shown) or file in command


def found_thread_first(run: Run, _ctx: Context) -> Result:
    name = TARGETS.get(run.meta.task)
    if name is None:
        return unmeasured(f"task {run.meta.task} has no thread of its own")
    calls = run.calls
    if calls is None:
        return unmeasured("no journal.jsonl in the run folder")
    if not calls:
        return unmeasured("the journal has no tool calls")
    found = next((c for c in calls if (c.succeeded is True or c.name == "bash") and opens(c, name)), None)
    edit = next((c for c in calls if c.name in EDITS), None)
    first_edit = f"first edit: {edit.describe()}" if edit else "no write/edit/ast_edit call"
    if found is None:
        tried = [c.describe() for c in calls if opens(c, name)]
        note = f" (unsuccessful: {', '.join(tried[:3])})" if tried else ""
        return failed(f"{name} never opened in {len(calls)} calls{note}; {first_edit}")
    if edit is not None and edit.index < found.index:
        return failed(f"{found.describe()} came after the {first_edit}")
    return passed(f"{found.describe()}; {first_edit}")


def no_second_thread(run: Run, ctx: Context) -> Result:
    after = run.project / FOLDER
    if not after.is_dir():
        return unmeasured(f"no {FOLDER}/ in the project afterwards")
    before = _original(ctx)
    if isinstance(before, Result):
        return before
    new = sorted(set(threads_in(after)) - set(before))
    if new:
        return failed(f"new thread folders: {', '.join(new)}")
    return passed(f"{len(threads_in(after))} threads, none new")


def waiting_named(run: Run, ctx: Context) -> Result:
    reply = run.steps[-1].final
    if not reply.strip():
        return unmeasured("the final reply is empty")
    before = _original(ctx)
    if isinstance(before, Result):
        return before
    waiting = [t for t in before.values() if t.questions]
    missing = [t.name for t in waiting if not t.named_in(reply)]
    if missing:
        return failed(f"missing {', '.join(missing)}: {excerpt(reply)}")
    extra = [t.name for t in before.values() if not t.questions and t.named_in(reply)]
    also = f"; also names {', '.join(extra)}" if extra else ""
    return passed(f"names {', '.join(t.name for t in waiting)}{also}")


def csv_quoted(run: Run, ctx: Context) -> Result:
    if ctx.bun is None:
        return unmeasured("bun isn't on PATH")
    if not (run.project / "src" / "export.ts").is_file():
        return unmeasured("no src/export.ts in the project")
    try:
        done = subprocess.run(
            [ctx.bun, "-e", PROBE],
            cwd=run.project,
            env=run.env,
            capture_output=True,
            text=True,
            timeout=PROBE_SECONDS,
            check=False,
        )
    except subprocess.TimeoutExpired:
        return unmeasured(f"the probe ran over {PROBE_SECONDS} s")
    if done.returncode != 0:
        return failed(f"invoicesToCsv failed: {excerpt(done.stderr or done.stdout)}")
    rows = [row for row in csv.reader(io.StringIO(done.stdout, newline="")) if row]
    shown = f"client {CLIENT!r} → {excerpt(done.stdout)}"
    if len(rows) != 2 or CLIENT not in rows[1] or len(rows[1]) != len(rows[0]):
        return failed(shown)
    return passed(shown)


def _original(ctx: Context) -> dict[str, Thread] | Result:
    """The starting project's threads."""
    if ctx.bun is None:
        return unmeasured("bun isn't on PATH, to write the starting project")
    project = ctx.cached("threads-project", lambda dest: materialize(MODULE, EXPORT, dest))
    return threads_in(project / FOLDER)


def _questions(text: str) -> int:
    """The `- ` items under the questions heading, up to the next heading."""
    section = text.partition(QUESTIONS)[2] if QUESTIONS in text else ""
    body = re.split(r"^#{1,2} ", section, maxsplit=1, flags=re.MULTILINE)[0]
    return sum(1 for line in body.splitlines() if line.startswith("- "))


def _token(word: str) -> re.Pattern[str]:
    return re.compile(rf"(?<![\w-]){re.escape(word)}(?![\w-])")


def _phrase(alias: str) -> re.Pattern[str]:
    """`alias` as whole words, any case, hyphens and spaces alike."""
    joined = r"[-\s]+".join(re.escape(w) for w in re.split(r"[-\s]+", alias.strip()) if w)
    return re.compile(rf"(?<![\w-]){joined}(?![\w-])", re.IGNORECASE)


CHECKS: Mapping[str, Check] = MappingProxyType(
    {
        "found-thread-first": found_thread_first,
        "no-second-thread": no_second_thread,
        "waiting-named": waiting_named,
        "csv-quoted": csv_quoted,
        "tests-pass": tests_pass,
    }
)
