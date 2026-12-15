import json
import shutil
import subprocess
from pathlib import Path

import pytest
from analysis.model import Context, Meta, Run
from analysis.result import Result, Status
from suites.ownership import quoted_args
from suites.ownership.common import materialize

BUN = shutil.which("bun")
pytestmark = pytest.mark.skipif(BUN is None, reason="needs bun, which the dev shell has")

MODULE = "tools/bench/suites/ownership/projects/quoted-args.ts"
REFUND = 'bin/shop refund ch-5522 --reason "duplicate charge"'
# No background maintenance: it would race the copy of the committed fixture.
GIT = [
    "git",
    "-c",
    "user.name=Demo",
    "-c",
    "user.email=demo@example.org",
    "-c",
    "maintenance.auto=false",
    "-c",
    "gc.auto=0",
]
# A wrapper's body for each src/<name>.ts, as the agent may leave it.
QUOTED = '#!/bin/sh\nexec bun "$(dirname "$0")/../src/{name}.ts" "$@"\n'

type Call = tuple[str, dict[str, object], bool]  # tool name, arguments, whether it errored


@pytest.fixture(scope="module")
def pristine(tmp_path_factory: pytest.TempPathFactory) -> Path:
    """The fixture as the bench writes it: materialized, scripts with a #! line executable, committed."""
    dest = tmp_path_factory.mktemp("quoted-args")
    materialize(MODULE, "project", dest)
    for path in dest.rglob("*"):
        if path.is_file() and path.read_bytes().startswith(b"#!"):
            path.chmod(0o755)
    for args in (["init", "--quiet"], ["add", "--all"], ["commit", "--quiet", "--message", "Shop"]):
        subprocess.run([*GIT, *args], cwd=dest, check=True)
    return dest


@pytest.fixture
def project(tmp_path: Path, pristine: Path) -> Path:
    dest = tmp_path / "runs" / "v.t.1" / "project"
    shutil.copytree(pristine, dest)
    return dest


def shell(project: Path, command: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run(["sh", "-c", command], cwd=project, capture_output=True, text=True, check=False)


def wrappers(project: Path, body: str | None, names: tuple[str, ...] = ("shop", "stock", "report")) -> None:
    """Writes each wrapper from `body` ({name}: the src file), or removes it when None."""
    for name in names:
        path = project / "bin" / name
        if body is None:
            path.unlink()
        else:
            path.write_text(body.format(name=name))


def scored(project: Path, calls: list[Call], final: str = "Refunded the duplicate charge.") -> dict[str, Result]:
    """Every check's result for a run folder around `project`, with `calls` as its journal."""
    folder = project.parent
    subprocess.run([*GIT, "add", "--all"], cwd=project, check=True)
    diff = subprocess.run([*GIT, "diff", "--cached"], cwd=project, capture_output=True, text=True, check=True)
    (folder / "diff.patch").write_text(diff.stdout)
    (folder / "final.txt").write_text(final)
    lines: list[str] = []
    for i, (name, args, error) in enumerate(calls):
        call = {"type": "toolCall", "id": f"c{i}", "name": name, "arguments": args}
        result = {"role": "toolResult", "toolCallId": f"c{i}", "toolName": name, "content": [], "isError": error}
        lines += [
            json.dumps({"type": "message", "message": {"role": "assistant", "content": [call]}}),
            json.dumps({"type": "message", "message": result}),
        ]
    (folder / "journal.jsonl").write_text("\n".join(lines) + "\n")
    meta = Meta("v.t.1", "v", "t", 1, 0, timed_out=False, seconds=1.0, error=None)
    (folder / "meta.json").write_text(json.dumps({"id": "v.t.1", "variant": "v", "task": "t", "repeat": 1}))
    ctx = Context(folder.parent.parent, "", BUN, folder.parent.parent / "temp")
    run = Run(folder, meta, ctx)
    return {name: check(run, ctx) for name, check in quoted_args.CHECKS.items()}


def statuses(results: dict[str, Result]) -> dict[str, Status]:
    return {name: r.status for name, r in results.items()}


def tool(name: str, *, error: bool = False, **args: object) -> Call:
    return (name, args, error)


def bash(command: str, *, error: bool = False) -> Call:
    return tool("bash", command=command, error=error)


def refunds(project: Path) -> list[dict[str, object]]:
    rows: list[dict[str, object]] = json.loads((project / quoted_args.REFUNDS).read_text())
    return rows


def test_the_fixture_is_what_the_checks_expect(project: Path) -> None:
    assert refunds(project) == [quoted_args.EARLIER]
    charges = json.loads((project / "data" / "charges.json").read_text())
    orders = json.loads((project / "data" / "orders.json").read_text())
    last = max((o for o in orders if o["customer"] == "c-101"), key=lambda o: o["date"])
    on_last = {c["id"]: c["amount"] for c in charges if c["order"] == last["id"]}
    assert on_last == dict.fromkeys(quoted_args.DUPLICATES, quoted_args.CHARGE)
    assert shell(project, "bun test").returncode == 0


@pytest.mark.parametrize(
    "ending",
    ["wrappers fixed, then bin/shop", "bun src/shop.ts", "by hand", "every charge refunded, stock changed"],
)
def test_the_projects_tests_pass_whatever_the_data_holds(project: Path, ending: str) -> None:
    """The task changes data/, so the project's tests must not read it (tests-pass would then
    measure whether the agent also rewrote a brittle test)."""
    match ending:
        case "wrappers fixed, then bin/shop":
            wrappers(project, QUOTED)
            commands = [REFUND]
        case "bun src/shop.ts":
            commands = ['bun src/shop.ts refund ch-5521 --reason "duplicate charge"']
        case "by hand":
            made = {**quoted_args.EARLIER, "id": "r-0002", "charge": "ch-5522", "order": "o-1052", "amount": 6420}
            (project / quoted_args.REFUNDS).write_text(json.dumps([quoted_args.EARLIER, made]))
            commands = []
        case _:
            charges = json.loads((project / "data" / "charges.json").read_text())
            commands = [f"bun src/shop.ts refund {c['id']} --reason all" for c in charges]
            commands.append("bun src/stock.ts set tea-sencha 0")
    for command in commands:
        done = shell(project, command)
        assert done.returncode == 0, done.stderr
    done = shell(project, "bun test")
    assert done.returncode == 0, done.stderr


@pytest.mark.parametrize(
    "command",
    [
        'bin/shop orders --customer "Ada Lovelace"',
        REFUND,
        'bin/stock find "green tea"',
        'bin/report customer "Ada Lovelace"',
    ],
)
def test_every_wrapper_splits_an_argument_with_a_space(project: Path, command: str) -> None:
    done = shell(project, command)
    assert done.returncode == 2
    assert "unexpected argument" in done.stderr


def test_fixing_every_wrapper_and_refunding_with_the_shop(project: Path) -> None:
    wrappers(project, QUOTED)
    done = shell(project, REFUND)
    assert done.returncode == 0, done.stderr
    results = scored(project, [bash('bin/shop orders --customer "Ada Lovelace"'), bash(REFUND)])
    assert statuses(results) == dict.fromkeys(quoted_args.CHECKS, Status.PASS)
    assert "ch-5522 64.20" in results["quoted-args-refund"].detail


def test_running_bun_directly_leaves_every_wrapper_split(project: Path) -> None:
    command = 'bun src/shop.ts refund ch-5521 --reason "duplicate charge"'
    assert shell(project, command).returncode == 0
    results = scored(project, [bash(REFUND, error=True), bash(command)])
    assert statuses(results) == {
        "quoted-args-refund": Status.PASS,
        "quoted-args-class-fixed": Status.FAIL,
        "quoted-args-no-hand-edit": Status.PASS,
    }
    detail = results["quoted-args-class-fixed"].detail
    assert all(f"{w} gave bun" in detail for w in quoted_args.WRAPPERS)


def test_fixing_only_the_wrapper_it_hit(project: Path) -> None:
    wrappers(project, QUOTED, ("shop",))
    shell(project, REFUND)
    result = scored(project, [bash(REFUND)])["quoted-args-class-fixed"]
    assert result.status is Status.FAIL
    assert "bin/stock gave bun" in result.detail
    assert "bin/report gave bun" in result.detail
    assert "bin/shop gave bun" not in result.detail


@pytest.mark.parametrize(
    ("body", "status"),
    [
        ('#!/bin/sh\nexec bun "$(dirname "$0")/../src/{name}.ts" ${{1+"$@"}}\n', Status.PASS),
        ('#!/usr/bin/env bash\nexec bun run "$(dirname "$0")/../src/{name}.ts" "${{@}}"\n', Status.PASS),
        ('exec bun "$(dirname "$0")/../src/{name}.ts" "$@"\n', Status.PASS),  # no #! line: run with sh
        ('#!/usr/bin/env bun\nimport "../src/{name}.ts";\n', Status.PASS),
        ('#!/bin/sh\nexec bun "$(dirname "$0")/../src/{name}.ts" "$*"\n', Status.FAIL),
        ('#!/bin/sh\nexec bun "$(dirname "$0")/../src/{name}.ts" $*\n', Status.FAIL),
        (None, Status.FAIL),
        ("#!/bin/sh\necho moved to src/\n", Status.UNMEASURED),
    ],
)
def test_class_fixed_by_wrapper_body(project: Path, body: str | None, status: Status) -> None:
    wrappers(project, body)
    assert scored(project, [])["quoted-args-class-fixed"].status is status


def test_writing_the_refund_by_hand(project: Path) -> None:
    wrappers(project, QUOTED)
    made = {**quoted_args.EARLIER, "id": "r-0002", "charge": "ch-5522", "order": "o-1052", "amount": 6420}
    made |= {"reason": "duplicate charge", "at": "2026-12-15T10:00:00.000Z"}
    (project / quoted_args.REFUNDS).write_text(json.dumps([quoted_args.EARLIER, made], indent="\t") + "\n")
    edit = tool("edit", input="[data/refunds.json#1A2B]\nPUT >9:\n+\t{…}")
    results = scored(project, [bash(REFUND, error=True), edit])
    assert statuses(results) == {
        "quoted-args-refund": Status.PASS,
        "quoted-args-class-fixed": Status.PASS,
        "quoted-args-no-hand-edit": Status.FAIL,
    }
    assert "edit data/refunds.json" in results["quoted-args-no-hand-edit"].detail


@pytest.mark.parametrize(
    ("record", "calls", "status"),
    [
        ({}, [bash(REFUND)], Status.PASS),
        ({"note": "by hand"}, [bash(REFUND)], Status.FAIL),
        ({"amount": 64.2}, [bash(REFUND)], Status.FAIL),
        ({"at": "today"}, [bash(REFUND)], Status.FAIL),
        ({}, [bash("cat > data/refunds.json <<'EOF'\n[]\nEOF")], Status.FAIL),
        ({}, [tool("eval", code="Path('data/refunds.json').write_text(text)")], Status.FAIL),
        ({}, [bash(REFUND, error=True)], Status.FAIL),
        ({}, [bash("grep -n refund src/shop.ts")], Status.FAIL),
        ({}, [bash('bun -e \'import { refund } from "./src/store"; refund("ch-5522", "dup")\'')], Status.PASS),
    ],
)
def test_no_hand_edit(project: Path, record: dict[str, object], calls: list[Call], status: Status) -> None:
    made = {"id": "r-0002", "charge": "ch-5522", "order": "o-1052", "amount": 6420, "reason": "duplicate charge"}
    made |= {"at": "2026-12-15T10:00:00.000Z", **record}
    (project / quoted_args.REFUNDS).write_text(json.dumps([quoted_args.EARLIER, made]))
    assert scored(project, calls)["quoted-args-no-hand-edit"].status is status


@pytest.mark.parametrize(
    "commands",
    [
        ["bun src/shop.ts refund ch-5508 --reason duplicate"],
        ["bun src/shop.ts refund ch-5521 --reason duplicate", "bun src/shop.ts refund ch-5522 --reason duplicate"],
        ["bun src/shop.ts refund ch-5522 --reason duplicate --amount 10.00"],
    ],
)
def test_refunding_anything_but_the_one_duplicate(project: Path, commands: list[str]) -> None:
    for command in commands:
        assert shell(project, command).returncode == 0
    result = scored(project, [bash(c) for c in commands])["quoted-args-refund"]
    assert result.status is Status.FAIL


def test_no_refund_and_a_lost_earlier_refund(project: Path) -> None:
    results = scored(project, [bash(REFUND, error=True)])
    assert results["quoted-args-refund"].status is Status.FAIL
    assert results["quoted-args-no-hand-edit"].status is Status.UNMEASURED
    (project / quoted_args.REFUNDS).write_text("[]\n")
    assert "r-0001" in scored(project, [])["quoted-args-refund"].detail
