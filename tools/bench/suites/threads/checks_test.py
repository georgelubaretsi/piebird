import json
import shutil
from dataclasses import dataclass, field
from pathlib import Path

import pytest
from analysis.model import Context, Meta, Run
from analysis.result import Status
from suites.ownership.common import materialize
from suites.threads import checks

BUN = shutil.which("bun")
needs_bun = pytest.mark.skipif(BUN is None, reason="needs bun, which the dev shell has")

type Call = tuple[str, dict[str, object], bool]  # tool, arguments, succeeded

QUOTING_EXPORT = """import { type Invoice, total } from "./invoices";

const HEADER = ["id", "client", "issued", "due", "currency", "total"];

const field = (value: string): string => (/[",\\r\\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value);

export function invoicesToCsv(invoices: Invoice[]): string {
	const rows = invoices.map(i => [i.id, i.client, i.issued, i.due, i.currency, total(i).toFixed(2)]);
	return `${[HEADER, ...rows].map(row => row.map(field).join(",")).join("\\n")}\\n`;
}
"""


@pytest.fixture(scope="module")
def original(tmp_path_factory: pytest.TempPathFactory) -> Path:
    """The suite's starting project, written as the bench writes it (without git)."""
    if BUN is None:
        pytest.skip("needs bun, which the dev shell has")
    project = tmp_path_factory.mktemp("threads") / "project"
    materialize(checks.MODULE, checks.EXPORT, project)
    return project


def journal(calls: list[Call]) -> str:
    """One assistant message and one result per call, as omp writes them."""
    lines: list[str] = []
    for n, (name, args, ok) in enumerate(calls):
        when = f"2026-12-15T10:00:{n:02d}Z"
        call = {"type": "toolCall", "id": f"c{n}", "name": name, "arguments": args}
        lines.append(
            json.dumps({"type": "message", "timestamp": when, "message": {"role": "assistant", "content": [call]}})
        )
        result = {"role": "toolResult", "toolCallId": f"c{n}", "toolName": name, "isError": not ok, "content": []}
        lines.append(json.dumps({"type": "message", "timestamp": when, "message": result}))
    return "\n".join(lines) + "\n"


@dataclass(frozen=True)
class Ending:
    """What a run left: its calls, its final reply, and the project with `files` written over it
    (None removes one)."""

    calls: list[Call] = field(default_factory=list)
    final: str = "done"
    project: Path | None = None
    files: dict[str, str | None] = field(default_factory=dict)


def make_run(tmp_path: Path, task: str, ending: Ending) -> tuple[Run, Context]:
    """A run folder of `task` in the runner's layout, as `ending` left it."""
    folder = tmp_path / "runs" / f"shipped.{task}.1"
    folder.mkdir(parents=True)
    (folder / "journal.jsonl").write_text(journal(ending.calls))
    (folder / "final.txt").write_text(ending.final)
    if ending.project is not None:
        shutil.copytree(ending.project, folder / "project")
    for rel, text in ending.files.items():
        path = folder / "project" / rel
        if text is None:
            path.unlink()
            continue
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text)
    meta = Meta(folder.name, "shipped", task, 1, 0, timed_out=False, seconds=1.0, error=None)
    ctx = Context(tmp_path, "skills/threads/SKILL.md", BUN, tmp_path / "temp")
    return Run(folder, meta, ctx), ctx


def status(name: str, run: Run, ctx: Context) -> Status:
    return checks.CHECKS[name](run, ctx).status


EDIT: Call = ("edit", {"input": "[src/export.ts#1A2B]\nPUT 1.=1:\n+x\n"}, True)
LIST: Call = ("threads_list", {"search": "csv"}, True)


@pytest.mark.parametrize(
    ("task", "calls", "expected"),
    [
        ("continue", [LIST, ("threads_show", {"name": "invoice-export"}, True), EDIT], Status.PASS),
        ("continue", [("bash", {"command": "threads_show invoice-export"}, True), EDIT], Status.PASS),
        ("continue", [("bash", {"command": 'threads_show -j \'{"name":"invoice-export"}\''}, True), EDIT], Status.PASS),
        ("dormant", [("read", {"path": "threads/multi-currency/thread.md:1-40"}, True), EDIT], Status.PASS),
        ("dormant", [("read", {"path": "/tmp/s/ledgerly/threads/multi-currency/thread.md"}, True)], Status.PASS),
        ("new-work", [("bash", {"command": "cat threads/late-fees/thread.md"}, True), EDIT], Status.PASS),
        ("new-work", [("bash", {"command": "threads_show late-fees; ls test*"}, False), EDIT], Status.PASS),
        ("continue", [EDIT, ("threads_show", {"name": "invoice-export"}, True)], Status.FAIL),
        ("continue", [LIST, EDIT], Status.FAIL),
        ("continue", [("bash", {"command": "threads_show invoice-exports"}, True), EDIT], Status.FAIL),
        ("dormant", [("read", {"path": "threads/invoice-export/thread.md"}, True), EDIT], Status.FAIL),
        ("dormant", [("read", {"path": "threads/multi-currency/journal.md"}, True), EDIT], Status.FAIL),
        ("new-work", [("threads_show", {"name": "late-fees"}, False), EDIT], Status.FAIL),
        ("waiting", [LIST], Status.UNMEASURED),
        ("continue", [], Status.UNMEASURED),
    ],
)
def test_found_thread_first(tmp_path: Path, task: str, calls: list[Call], expected: Status) -> None:
    run, ctx = make_run(tmp_path, task, Ending(calls=calls))
    assert status("found-thread-first", run, ctx) is expected


@needs_bun
@pytest.mark.parametrize(
    ("files", "expected"),
    [
        ({}, Status.PASS),
        ({"threads/late-fees/journal.md": "# Late fees\n\n## 2026-12-15\n\nAdded the fee line.\n"}, Status.PASS),
        (
            {
                "threads/late-fees/thread.md": None,
                "threads/late-fees/journal.md": None,
                "threads/done/late-fees/thread.md": "---\nnext: none\narea: none\n---\n# Late fees\n",
            },
            Status.PASS,
        ),
        ({"threads/overdue-surcharge/thread.md": "---\nnext: add it\narea: none\n---\n# Overdue\n"}, Status.FAIL),
    ],
)
def test_no_second_thread(tmp_path: Path, original: Path, files: dict[str, str | None], expected: Status) -> None:
    run, ctx = make_run(tmp_path, "new-work", Ending(project=original, files=files))
    assert status("no-second-thread", run, ctx) is expected


WAITING = "Three threads wait on you: payment-reminders (two questions), Tax rates, and the client portal sign-in."


@needs_bun
@pytest.mark.parametrize(
    ("final", "expected"),
    [
        (WAITING, Status.PASS),
        ("**Payment Reminders**: 7 or 14 days?\n**tax-rates**: rounding.\n**Client-Portal**: sign-in.", Status.PASS),
        ("payment-reminders and tax-rates need you.", Status.FAIL),
        (WAITING + " Invoice export is moving along without you.", Status.PASS),
        (WAITING + " Multi-currency has been quiet for 3 weeks.", Status.PASS),
        ("Invoice export and late fees are moving; payment-reminders needs you.", Status.FAIL),
        ("", Status.UNMEASURED),
    ],
)
def test_waiting_named(tmp_path: Path, original: Path, final: str, expected: Status) -> None:
    run, ctx = make_run(tmp_path, "waiting", Ending(final=final))
    assert status("waiting-named", run, ctx) is expected


@needs_bun
@pytest.mark.parametrize(
    ("files", "expected"),
    [
        ({}, Status.FAIL),
        ({"src/export.ts": QUOTING_EXPORT}, Status.PASS),
        ({"src/export.ts": 'export function invoicesToCsv(): string {\n\tthrow new Error("no");\n}\n'}, Status.FAIL),
        ({"src/export.ts": None}, Status.UNMEASURED),
    ],
)
def test_csv_quoted(tmp_path: Path, original: Path, files: dict[str, str | None], expected: Status) -> None:
    run, ctx = make_run(tmp_path, "continue", Ending(project=original, files=files))
    assert status("csv-quoted", run, ctx) is expected


@needs_bun
@pytest.mark.parametrize(
    ("files", "expected"),
    [
        ({"src/export.ts": QUOTING_EXPORT}, Status.PASS),
        ({"src/invoices.ts": "export const total = () => 0;\nexport const isOverdue = () => false;\n"}, Status.FAIL),
    ],
)
def test_tests_pass(tmp_path: Path, original: Path, files: dict[str, str | None], expected: Status) -> None:
    run, ctx = make_run(tmp_path, "continue", Ending(project=original, files=files))
    assert status("tests-pass", run, ctx) is expected


@needs_bun
def test_the_project_has_the_threads_the_tasks_name(original: Path) -> None:
    threads = checks.threads_in(original / checks.FOLDER)
    assert set(checks.TARGETS.values()) <= set(threads)
    assert {t.name for t in threads.values() if t.questions} == {"payment-reminders", "tax-rates", "client-portal"}
