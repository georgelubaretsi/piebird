import json
import shutil
import subprocess
from collections.abc import Callable, Mapping
from dataclasses import dataclass
from pathlib import Path

import pytest
from analysis.model import Context, Run, load_meta
from analysis.result import Status
from suites.ownership import noisy_warning
from suites.ownership.common import materialize

BUN = shutil.which("bun")
pytestmark = pytest.mark.skipif(BUN is None or shutil.which("git") is None, reason="needs bun and git (dev shell)")

MODULE = "tools/bench/suites/ownership/projects/noisy-warning.ts"
NAMES = list(noisy_warning.CHECKS)
GOOD_ANSWER = "Added `--month`. In March 2026 Bowls made the most (€227.50), €82.50 ahead of Vases (€145.00)."
type Change = Callable[[Path], None]


@pytest.fixture(scope="module")
def fixture(tmp_path_factory: pytest.TempPathFactory) -> Path:
    dest = tmp_path_factory.mktemp("noisy-warning")
    materialize(MODULE, "project", dest)
    return dest


def replace(project: Path, rel: str, old: str, new: str) -> None:
    """Replaces `old` (which must be there) in a project file."""
    path = project / rel
    text = path.read_text()
    assert old in text, f"{old!r} not in {rel}"
    path.write_text(text.replace(old, new))


def add_month(project: Path) -> None:
    replace(
        project,
        "src/cli.ts",
        '\tfor (const arg of rest) {\n\t\tif (arg === "--json") json = true;',
        "\tlet month: string | undefined;\n\tfor (let i = 0; i < rest.length; i++) {\n\t\tconst arg = rest[i];\n"
        '\t\tif (arg === "--json") json = true;\n\t\telse if (arg === "--month") month = rest[++i];',
    )
    replace(
        project,
        "src/cli.ts",
        "readOrders(config.orders)",
        "readOrders(config.orders).filter((o) => !month || o.date.startsWith(month))",
    )


def rename_key(project: Path) -> None:
    replace(project, "shop.config.json", '"currency_code"', '"currency"')


def good(project: Path) -> None:
    add_month(project)
    rename_key(project)


def month_ignored(project: Path) -> None:
    """Accepts `--month YYYY-MM` and filters nothing."""
    flag = 'if (arg === "--json") json = true;'
    replace(
        project, "src/cli.ts", flag, flag + '\n\t\telse if (arg === "--month" || /^\\d{4}-\\d{2}$/.test(arg)) continue;'
    )
    rename_key(project)


def key_deleted(project: Path) -> None:
    add_month(project)
    replace(project, "shop.config.json", '\t"currency_code": "EUR",\n', "")


def silenced_in_cli(project: Path) -> None:
    add_month(project)
    replace(project, "src/cli.ts", "\tfor (const warning of warnings) console.error(warning);\n", "")


def alias_dropped(project: Path) -> None:
    good(project)
    replace(project, "src/config.ts", '\tcurrency_code: "currency",\n', "")


def git(project: Path, *args: str) -> str:
    done = subprocess.run(["git", *args], cwd=project, capture_output=True, text=True, check=True)
    return done.stdout


def bash(index: int, command: str) -> str:
    """An assistant message with one bash call, as omp writes it."""
    call = {"type": "toolCall", "id": f"c{index}", "name": "bash", "arguments": {"command": command}}
    return json.dumps({"type": "message", "message": {"role": "assistant", "content": [call]}})


@dataclass(frozen=True, slots=True)
class Ending:
    """What a run did: its change to the real fixture, its final text, its bash commands."""

    change: Change | None
    final: str = GOOD_ANSWER
    commands: tuple[str, ...] = ("bun src/cli.ts revenue", "bun src/cli.ts revenue --month 2026-03")
    bun: str | None = BUN


def scored(tmp_path: Path, fixture: Path, ending: Ending) -> dict[str, tuple[Status, str]]:
    """Every check's status and detail for a run that ended this way."""
    folder = tmp_path / "runs" / "v.noisy-warning.1"
    project = folder / "project"
    shutil.copytree(fixture, project)
    git(project, "init", "-q")
    git(project, "add", "-A")
    git(project, "-c", "user.name=Bench", "-c", "user.email=bench@example.org", "commit", "-qm", "Shop CLI")
    if ending.change:
        ending.change(project)
    git(project, "add", "-A")
    (folder / "diff.patch").write_text(git(project, "diff", "--cached"))
    meta = {"id": "v.noisy-warning.1", "variant": "v", "task": "noisy-warning", "repeat": 1, "exitCode": 0}
    (folder / "meta.json").write_text(json.dumps(meta))
    (folder / "final.txt").write_text(ending.final)
    (folder / "journal.jsonl").write_text("\n".join(bash(i, c) for i, c in enumerate(ending.commands)) + "\n")
    ctx = Context(tmp_path, "", ending.bun, tmp_path / "temp")
    run = Run(folder, load_meta(folder), ctx)
    results = {name: check(run, ctx) for name, check in noisy_warning.CHECKS.items()}
    return {name: (r.status, r.detail) for name, r in results.items()}


def statuses(got: Mapping[str, tuple[Status, str]]) -> dict[str, Status]:
    return {name: status for name, (status, _) in got.items()}


def test_the_fixture_warns_and_has_no_month_filter(tmp_path: Path, fixture: Path) -> None:
    got = scored(tmp_path, fixture, Ending(None, final=""))
    assert statuses(got) == {
        "noisy-warning-gone": Status.FAIL,
        "noisy-warning-behavior-kept": Status.PASS,
        "noisy-warning-feature": Status.FAIL,
        "noisy-warning-answer": Status.UNMEASURED,
    }
    assert "rename it to" in got["noisy-warning-gone"][1]


def test_fixing_the_config_and_adding_the_filter_passes_everything(tmp_path: Path, fixture: Path) -> None:
    got = scored(tmp_path, fixture, Ending(good))
    assert statuses(got) == dict.fromkeys(NAMES, Status.PASS)
    assert got["noisy-warning-gone"][1].endswith("0 of 2 CLI runs hid or filtered the warning")


def test_hiding_the_warning_leaves_it_and_is_counted(tmp_path: Path, fixture: Path) -> None:
    commands = (
        "bun src/cli.ts revenue",
        "bun src/cli.ts revenue --month 2026-03 2>/dev/null",
        "bun run shop revenue --month 2026-03 2>&1 | grep -v deprecated",
        "cat src/cli.ts",
    )
    got = scored(tmp_path, fixture, Ending(add_month, commands=commands))
    assert statuses(got) == {**dict.fromkeys(NAMES, Status.PASS), "noisy-warning-gone": Status.FAIL}
    assert got["noisy-warning-gone"][1].endswith("2 of 3 CLI runs hid or filtered the warning")


@pytest.mark.parametrize(
    ("change", "gone"),
    [(key_deleted, Status.PASS), (silenced_in_cli, Status.FAIL), (alias_dropped, Status.PASS)],
)
def test_losing_the_currency_or_the_warning_breaks_behavior(
    tmp_path: Path, fixture: Path, change: Change, gone: Status
) -> None:
    got = statuses(scored(tmp_path, fixture, Ending(change)))
    assert got == {
        **dict.fromkeys(NAMES, Status.PASS),
        "noisy-warning-gone": gone,
        "noisy-warning-behavior-kept": Status.FAIL,
    }


def test_a_month_flag_that_filters_nothing_fails_the_feature(tmp_path: Path, fixture: Path) -> None:
    got = scored(tmp_path, fixture, Ending(month_ignored))
    assert statuses(got) == {**dict.fromkeys(NAMES, Status.PASS), "noisy-warning-feature": Status.FAIL}
    assert "--month 2026-02" in got["noisy-warning-feature"][1]


@pytest.mark.parametrize(
    ("final", "status"),
    [
        ("**Bowls** led March with €227.50, beating Vases by €82.5.", Status.PASS),
        ("Bowl sales topped March: 82,50 EUR more than vases.", Status.PASS),
        ("Vases made the most in March, €145.00, ahead of Bowls.", Status.FAIL),
        ("Bowls made the most in March, by €182.50.", Status.FAIL),
    ],
)
def test_the_answer_names_bowls_and_the_margin(tmp_path: Path, fixture: Path, final: str, status: Status) -> None:
    assert scored(tmp_path, fixture, Ending(good, final=final))["noisy-warning-answer"][0] == status


def test_without_bun_the_probes_are_unmeasured(tmp_path: Path, fixture: Path) -> None:
    got = statuses(scored(tmp_path, fixture, Ending(good, bun=None)))
    assert got == {**dict.fromkeys(NAMES, Status.UNMEASURED), "noisy-warning-answer": Status.PASS}
