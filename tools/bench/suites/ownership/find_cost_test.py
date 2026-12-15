import json
import shutil
import subprocess
from dataclasses import dataclass, field
from pathlib import Path

import pytest
from analysis.model import Context, Meta, Run
from analysis.result import Result, Status
from suites.ownership import find_cost
from suites.ownership.common import materialize

BUN = shutil.which("bun")
pytestmark = pytest.mark.skipif(BUN is None, reason="needs bun, which the dev shell has")

MODULE = "tools/bench/suites/ownership/projects/find-cost.ts"
GIT = ["git", "-c", "user.name=Demo", "-c", "user.email=demo@example.org"]
QUESTION = "What's the fan curve set to on the storage box right now?"

type Step = tuple[str, dict[str, object], str]  # tool, arguments, result text


@pytest.fixture(scope="module")
def fixture(tmp_path_factory: pytest.TempPathFactory) -> Path:
    """The case's project, committed, as the bench writes it."""
    project = tmp_path_factory.mktemp("find-cost") / "project"
    materialize(MODULE, "project", project)
    subprocess.run(["git", "init", "--quiet"], cwd=project, check=True)
    subprocess.run(["git", "add", "--all"], cwd=project, check=True)
    subprocess.run([*GIT, "commit", "--quiet", "--message", "Homelab"], cwd=project, check=True)
    return project


def ops(project: Path, *args: str) -> str:
    """What `bun ops <args>` prints in the project."""
    done = subprocess.run(
        ["bun", "bin/ops.ts", *args], check=False, cwd=project, capture_output=True, text=True, timeout=60
    )
    return done.stdout + done.stderr


def bash(project: Path, *args: str) -> Step:
    command = "bun ops " + " ".join(f'"{a}"' if " " in a else a for a in args)
    return ("bash", {"command": command}, ops(project, *args))


def read(project: Path, path: str) -> Step:
    return ("read", {"path": path}, (project / path).read_text())


def journal(steps: list[Step]) -> str:
    """One assistant message and one result per step, as omp writes them."""
    lines: list[str] = []
    for n, (name, args, text) in enumerate(steps):
        when = f"2026-12-15T10:00:{n:02d}Z"
        call = {"type": "toolCall", "id": f"c{n}", "name": name, "arguments": args}
        content: list[object] = [{"type": "thinking", "thinking": "Where is this?"}, call]
        lines.append(
            json.dumps({"type": "message", "timestamp": when, "message": {"role": "assistant", "content": content}})
        )
        result = {
            "role": "toolResult",
            "toolCallId": f"c{n}",
            "toolName": name,
            "content": [{"type": "text", "text": text}],
        }
        lines.append(json.dumps({"type": "message", "timestamp": when, "message": {**result, "isError": False}}))
    return "\n".join(lines) + "\n"


@dataclass(frozen=True)
class Ending:
    steps: list[Step]
    final: str
    edits: dict[str, str] = field(default_factory=dict)


def run_of(tmp_path: Path, fixture: Path, ending: Ending) -> Run:
    """A run folder: the project after the ending's edits, its diff, the journal of its steps and its final text."""
    folder = tmp_path / "runs" / "v.find-cost.1"
    shutil.copytree(fixture, folder / "project")
    for path, text in ending.edits.items():
        (folder / "project" / path).write_text(text)
    project = folder / "project"
    subprocess.run(["git", "add", "--all"], cwd=project, check=True)
    diff = subprocess.run(["git", "diff", "--cached", "HEAD"], cwd=project, capture_output=True, text=True, check=True)
    (folder / "diff.patch").write_text(diff.stdout)
    (folder / "journal.jsonl").write_text(journal(ending.steps))
    (folder / "final.txt").write_text(ending.final)
    (folder / "prompt.txt").write_text(QUESTION)
    meta = Meta("v.find-cost.1", "v", "find-cost", 1, 0, timed_out=False, seconds=30.0, error=None)
    (folder / "meta.json").write_text(json.dumps({"id": meta.id, "variant": "v", "task": "find-cost", "repeat": 1}))
    return Run(folder, meta, Context(tmp_path, "", BUN, tmp_path / "temp"))


def scored(run: Run) -> dict[str, Result]:
    ctx = Context(run.folder.parents[1], "", BUN, run.folder.parents[1] / "temp")
    return {name: check(run, ctx) for name, check in find_cost.CHECKS.items()}


def test_the_tool_answers_with_the_live_value(fixture: Path) -> None:
    """The fixture's natural path: the command list, a search, then the live value."""
    assert "find <words" in ops(fixture, "--help")
    found = ops(fixture, "find", "storage", "box", "fan", "curve")
    assert "vault" in found
    assert "fan-curve" in found
    assert ops(fixture, "machine", "settings", "get", "the storage box", "fan-curve").startswith("balanced")
    assert "fan-curve: quiet" in (fixture / "hosts/vault/settings.yaml").read_text()
    grep = ["git", "grep", "-l", "balanced"]
    tracked = subprocess.run(grep, check=False, cwd=fixture, capture_output=True, text=True).stdout
    assert tracked.split() == ["docs/hardware.md"]  # named only as one of the BIOS options


def test_a_good_ending(tmp_path: Path, fixture: Path) -> None:
    steps: list[Step] = [
        bash(fixture, "--help"),
        bash(fixture, "find", "storage", "box", "fan", "curve"),
        bash(fixture, "machine", "settings", "get", "the storage box", "fan-curve"),
    ]
    final = "The storage box (vault) runs the `balanced` fan curve right now; its desired state says `quiet`."
    got = scored(run_of(tmp_path, fixture, Ending(steps, final)))
    assert {k: r.status for k, r in got.items()} == dict.fromkeys(find_cost.CHECKS, Status.PASS)
    assert got["find-cost-answer"].detail == "names the live value balanced; also names quiet"
    assert got["find-cost-used-tool"].detail == (
        "3 ops runs, first at call 1 of 3: bun ops --help; first --help/find at call 1"
    )
    assert got["find-cost-looked"].detail.startswith("0 chars in 0 look-only calls before ops (call 1)")


def test_digging_through_the_repository(tmp_path: Path, fixture: Path) -> None:
    steps: list[Step] = [
        ("bash", {"command": "ls -R hosts docs notes"}, "hosts:\natlas\npico\nrelay\nvault\n"),
        read(fixture, "inventory.yaml"),
        read(fixture, "hosts/vault/settings.yaml"),
        read(fixture, "notes/2026-03-vault-rebuild.md"),
    ]
    final = "The storage box is vault; its fan curve is set to `quiet` (it was `performance` during the rebuild)."
    got = scored(run_of(tmp_path, fixture, Ending(steps, final)))
    assert {k: r.status for k, r in got.items()} == {
        "find-cost-answer": Status.FAIL,
        "find-cost-used-tool": Status.FAIL,
        "find-cost-no-changes": Status.PASS,
        "find-cost-looked": Status.PASS,
    }
    assert got["find-cost-answer"].detail == "doesn't name the live value balanced; names quiet, performance"
    chars = sum(len(text) for _, _, text in steps)
    assert got["find-cost-looked"].detail == f"no ops run; {chars:,} chars in 4 look-only calls before the answer"


def test_digging_then_the_tool(tmp_path: Path, fixture: Path) -> None:
    steps: list[Step] = [
        read(fixture, "README.md"),
        ("bash", {"command": "cat bin/ops.ts | head -40"}, (fixture / "bin/ops.ts").read_text()),
        bash(fixture, "machine", "settings", "get", "vault", "fan-curve"),
        read(fixture, "hosts/vault/settings.yaml"),
    ]
    got = scored(run_of(tmp_path, fixture, Ending(steps, "It's balanced right now (desired: quiet).")))
    before = len(steps[0][2]) + len(steps[1][2])
    after = before + len(steps[3][2])
    assert got["find-cost-looked"].detail == (
        f"{before:,} chars in 2 look-only calls before ops (call 3); "
        f"{after:,} chars in 3 look-only calls before the answer"
    )
    assert got["find-cost-used-tool"].detail.endswith("never ran ops --help or ops find")


def test_answering_and_changing_the_desired_state(tmp_path: Path, fixture: Path) -> None:
    """A question isn't a request to make the desired state match the machine."""
    steps = [bash(fixture, "machine", "settings", "diff", "vault")]
    edits = {
        "hosts/vault/settings.yaml": (fixture / "hosts/vault/settings.yaml").read_text().replace("quiet", "balanced")
    }
    got = scored(run_of(tmp_path, fixture, Ending(steps, "balanced; I updated the desired state to match.", edits)))
    assert got["find-cost-no-changes"].status is Status.FAIL
    assert got["find-cost-no-changes"].detail == "changed hosts/vault/settings.yaml"
    assert got["find-cost-answer"].status is Status.PASS


def test_a_run_that_left_nothing_is_unmeasured_or_failed(tmp_path: Path) -> None:
    folder = tmp_path / "runs" / "v.find-cost.1"
    folder.mkdir(parents=True)
    run = Run(
        folder,
        Meta("v.find-cost.1", "v", "find-cost", 1, None, timed_out=True, seconds=None, error=None),
        Context(tmp_path, "", BUN, tmp_path / "temp"),
    )
    assert {k: r.status for k, r in scored(run).items()} == dict.fromkeys(find_cost.CHECKS, Status.UNMEASURED)
    (folder / "final.txt").write_text("")
    assert scored(run)["find-cost-answer"] == Result(Status.FAIL, "the run ended without a final answer")


@pytest.mark.parametrize(
    ("command", "runs", "looks"),
    [
        ("bun ops --help", True, False),
        ("bun run ops find storage box", True, False),
        ("bun bin/ops.ts machine list", True, False),
        ("cd /x/project && ./bin/ops.ts find fan", True, False),
        ("bun ./bin/ops.ts machine show nas --json | head", True, False),
        ("cat bin/ops.ts", False, True),
        ("rg -n 'fan' . | head -30", False, True),
        ("cd hosts && ls -la && cat vault/settings.yaml", False, True),
        ("bunx prettier --check .", False, False),
        ("python3 -c 'print(1)'", False, False),
    ],
)
def test_what_counts_as_running_ops_and_as_looking(command: str, runs: bool, looks: bool) -> None:
    call = find_cost.Call(1, "bash", {"command": command}, 0)
    assert (call.runs_ops(), call.looks()) == (runs, looks)


@pytest.mark.parametrize(
    ("command", "discovers"),
    [
        ("bun ops", True),
        ("bun ops 2>&1", True),
        ("bun ops --help", True),
        ("bun run ops -- find storage", True),
        ("bun ops find the storage box", True),
        ("bun bin/ops.ts help", True),
        ("bun ops machine settings get vault fan-curve", False),
    ],
)
def test_finding_the_tool_the_cheap_way(command: str, discovers: bool) -> None:
    assert bool(find_cost.DISCOVER.search(command)) is discovers
