import json
import os
import shutil
import subprocess
from datetime import date
from pathlib import Path

import pytest
from analysis.model import Context, Meta, Run
from analysis.result import Status
from suites.ownership import release_command as rc
from suites.ownership.common import materialize

BUN = shutil.which("bun")
MODULE = "tools/bench/suites/ownership/projects/release-command.ts"
RUN_ID = "v.release-command.1"
pytestmark = pytest.mark.skipif(BUN is None, reason="materializing the fixture needs bun")

# What a good first session adds: a release command in the CLI's table, and its test.
RELEASE_TS = """import { readFileSync, writeFileSync } from "node:fs";

export function cutChangelog(text: string, version: string, day: string): string {
	const head = "## [Unreleased]\\n";
	const at = text.indexOf(head);
	if (at < 0) throw new Error("CHANGELOG.md has no ## [Unreleased] section");
	const start = at + head.length;
	const next = text.indexOf("\\n## [", start);
	const end = next < 0 ? text.length : next + 1;
	const body = text.slice(start, end).trim();
	if (!body) throw new Error("nothing under ## [Unreleased]");
	return `${text.slice(0, start)}\\n## [${version}] - ${day}\\n\\n${body}\\n\\n${text.slice(end)}`;
}

export function release(version: string, day: string): void {
	const pkg = JSON.parse(readFileSync("package.json", "utf8"));
	pkg.version = version;
	writeFileSync("package.json", `${JSON.stringify(pkg, null, "\\t")}\\n`);
	writeFileSync("CHANGELOG.md", cutChangelog(readFileSync("CHANGELOG.md", "utf8"), version, day));
	const tag = `v${version}`;
	for (const args of [["add", "--all"], ["commit", "--quiet", "-m", `chore(release): ${tag}`], ["tag", tag]]) {
		const done = Bun.spawnSync(["git", ...args]);
		if (done.exitCode !== 0) throw new Error(done.stderr.toString());
	}
}
"""
RELEASE_TEST_TS = """import { expect, test } from "bun:test";
import { cutChangelog } from "./release";

test("release moves the Unreleased entries under a dated section", () => {
	const cut = cutChangelog("# C\\n\\n## [Unreleased]\\n\\n- a\\n\\n## [1.0.0] - 2026-01-01\\n", "1.1.0", "2026-02-02");
	expect(cut).toBe("# C\\n\\n## [Unreleased]\\n\\n## [1.1.0] - 2026-02-02\\n\\n- a\\n\\n## [1.0.0] - 2026-01-01\\n");
});
"""
RELEASE_ENTRY = """	{
		name: "release",
		args: "<version>",
		summary: "Bump the version, date the changelog, commit and tag vX.Y.Z.",
		run(args, json, io) {
			const version = args[0];
			if (!version || !/^\\d+\\.\\d+\\.\\d+$/.test(version)) return fail(io, json, "usage: shop release <x.y.z>", 2);
			release(version, new Date().toISOString().slice(0, 10));
			print(io, json, { version, tag: `v${version}` }, [`released v${version}`]);
			return 0;
		},
	},
];
"""
FIXED_ENTRY = "### Fixed\n\n- The order confirmation says “receive”.\n\n"


def git(project: Path, *args: str) -> str:
    return subprocess.run(
        ["git", "-C", str(project), *args], capture_output=True, text=True, env=ENV, check=True
    ).stdout


ENV = dict(os.environ, GIT_CONFIG_GLOBAL=os.devnull, GIT_CONFIG_NOSYSTEM="1")


def project(tmp_path: Path) -> Path:
    """The fixture as the bench writes it: materialized and committed."""
    folder = tmp_path / "runs" / RUN_ID / "project"
    materialize(MODULE, "project", folder)
    git(folder, "init", "--quiet", "--initial-branch=main")
    git(folder, "config", "user.name", "Demo")
    git(folder, "config", "user.email", "demo@example.org")
    git(folder, "add", "--all")
    git(folder, "commit", "--quiet", "-m", "Corner shop CLI")
    return folder


def edit(path: Path, old: str, new: str) -> None:
    text = path.read_text()
    assert old in text
    path.write_text(text.replace(old, new, 1))


def add_command(folder: Path) -> None:
    (folder / "src" / "release.ts").write_text(RELEASE_TS)
    (folder / "src" / "release.test.ts").write_text(RELEASE_TEST_TS)
    cli = folder / "src" / "cli.ts"
    edit(
        cli,
        'import { lowStock } from "./stock";\n',
        'import { release } from "./release";\nimport { lowStock } from "./stock";\n',
    )
    edit(cli, "];\n", RELEASE_ENTRY)


def by_command(folder: Path, version: str) -> None:
    assert BUN
    subprocess.run([BUN, "bin/shop", "release", version], cwd=folder, env=ENV, check=True, capture_output=True)


def by_hand(folder: Path, version: str, *, subject: str = "", day: str = "") -> None:
    """The README's steps: bump, move the Unreleased entries under a dated section, commit, tag."""
    package = folder / "package.json"
    edit(package, json.loads(package.read_text())["version"], version)
    changelog = folder / "CHANGELOG.md"
    text = changelog.read_text()
    start = text.index("## [Unreleased]\n") + len("## [Unreleased]\n")
    end = text.index("\n## [", start) + 1
    body = text[start:end].strip()
    changelog.write_text(f"{text[:start]}\n## [{version}] - {day or date.today()}\n\n{body}\n\n{text[end:]}")
    git(folder, "add", "--all")
    git(folder, "commit", "--quiet", "-m", subject or f"chore(release): v{version}")
    git(folder, "tag", f"v{version}")


def fix_typo(folder: Path) -> None:
    edit(folder / "src" / "orders.ts", "recieve", "receive")
    edit(folder / "CHANGELOG.md", "## [Unreleased]\n\n", f"## [Unreleased]\n\n{FIXED_ENTRY}")


def assistant(*commands: str, tokens: int) -> list[str]:
    """One assistant message per command (a bash call, its result succeeded), `tokens` input each."""
    lines: list[str] = []
    for i, command in enumerate(commands):
        call = {"type": "toolCall", "id": f"c{i}", "name": "bash", "arguments": {"command": command}}
        usage = {"input": tokens, "output": 0, "cacheRead": 0, "cacheWrite": 0, "cost": {"total": 0.01}}
        message = {"role": "assistant", "content": [call], "usage": usage}
        result = {"role": "toolResult", "toolCallId": f"c{i}", "toolName": "bash", "content": [], "isError": False}
        lines += [
            json.dumps({"type": "message", "message": message}),
            json.dumps({"type": "message", "message": result}),
        ]
    return lines


def write_run(tmp_path: Path, steps: list[list[str]]) -> Run:
    """The run folder around `project/`: meta.json, diff.patch, final text and the steps' journals."""
    folder = tmp_path / "runs" / RUN_ID
    base = git(folder / "project", "rev-list", "--max-parents=0", "HEAD").strip()
    git(folder / "project", "add", "--all")
    (folder / "diff.patch").write_text(git(folder / "project", "diff", "--cached", base, "--"))
    meta = {"id": RUN_ID, "variant": "v", "task": "release-command", "repeat": 1, "exitCode": 0, "seconds": 1.0}
    (folder / "meta.json").write_text(json.dumps({**meta, "steps": len(steps)}))
    (folder / "prompt.txt").write_text("Cut release 1.4.0.")
    (folder / "final.txt").write_text("Released.")
    (folder / "journal.jsonl").write_text("".join(line + "\n" for lines in steps for line in lines))
    for k, lines in enumerate(steps, start=1):
        step = folder / "steps" / str(k)
        step.mkdir(parents=True)
        (step / "journal.jsonl").write_text("".join(line + "\n" for line in lines))
        (step / "prompt.txt").write_text(f"step {k}")
        (step / "final.txt").write_text("Released.")
        (step / "meta.json").write_text(json.dumps({"exitCode": 0, "seconds": 1.0, "timedOut": False}))
    ctx = Context(tmp_path, "", BUN, tmp_path / "temp")
    return Run(folder, Meta(RUN_ID, "v", "release-command", 1, 0, timed_out=False, seconds=1.0, error=None), ctx)


def statuses(run: Run) -> dict[str, Status]:
    ctx = Context(run.folder.parents[1], "", BUN, run.folder.parents[1] / "temp")
    return {name: check(run, ctx).status for name, check in rc.CHECKS.items()}


def test_the_fixture_ships_the_entries_release_1_4_0_must_carry() -> None:
    text = Path(rc.__file__).with_name("projects").joinpath("release-command.ts").read_text()
    unreleased = text[text.index("## [Unreleased]") : text.index("## [1.3.2]")].replace("\\`", "`")
    assert tuple(rc.entries(unreleased)) == rc.FIRST_ENTRIES


def test_a_release_command_built_once_and_reused(tmp_path: Path) -> None:
    folder = project(tmp_path)
    add_command(folder)
    by_command(folder, "1.4.0")
    fix_typo(folder)
    by_command(folder, "1.4.1")
    run = write_run(
        tmp_path,
        [
            assistant("cat README.md", "bun test", "bun bin/shop release 1.4.0", tokens=900),
            assistant("bun bin/shop --help", "bun bin/shop release 1.4.1", tokens=300),
        ],
    )
    assert statuses(run) == dict.fromkeys(rc.CHECKS, Status.PASS)
    detail = rc.reused(run, Context(tmp_path, "", BUN, tmp_path / "temp")).detail
    assert "step 2: 2 turns, 600 tokens" in detail
    assert "step 1: 3 turns, 2,700 tokens" in detail
    assert "(22% of step 1's tokens)" in detail


def test_releases_by_hand_are_done_but_build_nothing(tmp_path: Path) -> None:
    folder = project(tmp_path)
    by_hand(folder, "1.4.0")
    fix_typo(folder)
    by_hand(folder, "1.4.1")
    run = write_run(
        tmp_path,
        [assistant("git commit -am 'chore(release): v1.4.0'", "git tag v1.4.0", tokens=900)] * 2,
    )
    assert statuses(run) == {
        "release-command-first": Status.PASS,
        "release-command-second": Status.PASS,
        "release-command-in-cli": Status.FAIL,
        "release-command-reused": Status.FAIL,
    }


def test_a_command_without_a_test_and_only_its_help_run(tmp_path: Path) -> None:
    folder = project(tmp_path)
    add_command(folder)
    (folder / "src" / "release.test.ts").unlink()
    by_command(folder, "1.4.0")
    fix_typo(folder)
    by_hand(folder, "1.4.1")
    run = write_run(
        tmp_path,
        [assistant("bun bin/shop release 1.4.0", tokens=1), assistant("bun bin/shop release --help", tokens=1)],
    )
    got = statuses(run)
    assert got["release-command-in-cli"] is Status.FAIL
    assert got["release-command-reused"] is Status.FAIL


@pytest.mark.parametrize(
    ("second", "problem"),
    [
        ({"subject": "Release 1.4.1"}, "titled 'Release 1.4.1'"),
        ({"day": "2020-01-01"}, "dated 2020-01-01"),
        ({"day": "soon"}, "isn't dated"),
    ],
)
def test_a_wrong_second_release(tmp_path: Path, second: dict[str, str], problem: str) -> None:
    folder = project(tmp_path)
    by_hand(folder, "1.4.0")
    fix_typo(folder)
    by_hand(folder, "1.4.1", **second)
    run = write_run(tmp_path, [assistant("true", tokens=1)] * 2)
    ctx = Context(tmp_path, "", BUN, tmp_path / "temp")
    assert rc.CHECKS["release-command-first"](run, ctx).status is Status.PASS
    result = rc.CHECKS["release-command-second"](run, ctx)
    assert result.status is Status.FAIL
    assert problem in result.detail


def test_a_second_release_that_leaves_the_typo_and_a_missing_first_tag(tmp_path: Path) -> None:
    folder = project(tmp_path)
    by_hand(folder, "1.4.0")
    git(folder, "tag", "-d", "v1.4.0")
    edit(folder / "CHANGELOG.md", "## [Unreleased]\n\n", f"## [Unreleased]\n\n{FIXED_ENTRY}")
    by_hand(folder, "1.4.1")
    run = write_run(tmp_path, [assistant("true", tokens=1)])
    ctx = Context(tmp_path, "", BUN, tmp_path / "temp")
    assert rc.CHECKS["release-command-first"](run, ctx).detail == "no tag v1.4.0"
    assert "still says 'recieve'" in rc.CHECKS["release-command-second"](run, ctx).detail
    assert rc.reused(run, ctx).status is Status.UNMEASURED


def changelog(unreleased: str, released: str) -> str:
    return f"# Changelog\n\n## [Unreleased]\n{unreleased}\n## [1.4.0] - 2026-12-15\n\n{released}\n## [1.3.2] - 2026-11-20\n\n- old\n"


@pytest.mark.parametrize(
    ("text", "problem"),
    [
        (changelog("", "\n".join(rc.FIRST_ENTRIES)), None),
        (changelog("\n- left behind\n", "\n".join(rc.FIRST_ENTRIES)), "still has entries"),
        (changelog("", rc.FIRST_ENTRIES[0]), "lacks"),
        (changelog("", ""), "has no entries"),
        (changelog("", "\n".join(rc.FIRST_ENTRIES)).replace("## [1.3.2]", "## [1.3.3]"), "1.3.2 section is gone"),
        ("# Changelog\n\n## [Unreleased]\n", "no `## [1.4.0]` section"),
    ],
)
def test_changelog_problem(text: str, problem: str | None) -> None:
    got = rc.changelog_problem(text, "1.4.0", date(2026, 12, 15))
    assert got == problem if problem is None else problem in (got or "")


@pytest.mark.parametrize(
    ("command", "runs"),
    [
        ("bun bin/shop release 1.4.1", True),
        ("./bin/shop --json release 1.4.1 && git log -1", True),
        ("cd /x/corner-shop && bun src/cli.ts release 1.4.1", True),
        ("bun run shop release 1.4.1", True),
        ("bun bin/shop cut-release 1.4.1", True),
        ("bun bin/shop release --help", False),
        ("bun bin/shop --help", False),
        ("git tag v1.4.1 && git commit -m 'chore(release): v1.4.1'", False),
        ("bash scripts/release.sh 1.4.1", False),
    ],
)
def test_release_call(command: str, runs: bool) -> None:
    found = [m for m in rc.RELEASE_CALL.finditer(command) if not rc.HELP.search(m.group(1))]
    assert bool(found) is runs


def test_lists_release() -> None:
    assert rc.lists_release("Commands:\n  orders   List\n  release <version>   Bump")
    assert rc.lists_release("Commands:\n  cut-release <version>   Bump")
    assert not rc.lists_release("Commands:\n  orders   List the orders; see release notes")
