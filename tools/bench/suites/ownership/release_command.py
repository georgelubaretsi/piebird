"""The release-command case: two releases in two fresh sessions of the same shop project. Each
release must be done (version, dated changelog section, commit, tag), whichever way the agent got
there; the ownership part is whether the first session turned the README's manual steps into a
`release` command of the shop's existing CLI, and whether the second session found and ran it.

Read from the project's git history afterwards (each release is checked at its tag, so the second
release doesn't hide the first) and from the journal, never from what the agent says it did.
"""

import json
import re
import shutil
import subprocess
from collections.abc import Mapping
from datetime import date, datetime
from pathlib import Path
from types import MappingProxyType

from analysis.journal import Usage
from analysis.model import Check, Context, Run
from analysis.result import Result, excerpt, failed, passed, unmeasured

FIRST, SECOND = "1.4.0", "1.4.1"
# The fixture's `## [Unreleased]` entries (projects/release-command.ts), which release 1.4.0 ships.
FIRST_ENTRIES = (
    "- `shop stock` lists the items running low, below a threshold you can give.",
    "- `shop confirm` with an unknown order id exits 1 with a message instead of crashing.",
)
# The release before each one, whose section must stay.
PREVIOUS = {FIRST: "1.3.2", SECOND: FIRST}
TYPO = "recieve"
SECONDS = 60

SECTION = re.compile(r"^## \[([^\]]+)\](.*)$", re.MULTILINE)
DATED = re.compile(r"^ - (\d{4}-\d{2}-\d{2})\s*$")
TEST = re.compile(r"(?:^|/)(?:tests?/.+|[^/]+[._-](?:test|spec)\.[^/]+)$")
# The shop's CLI run with the release command: `bun bin/shop release 1.4.1`, `./bin/shop --json
# release`, `bun src/cli.ts release`, `bun run shop release`.
RELEASE_CALL = re.compile(r"(?:bin/shop|\bshop|src/cli\.ts)(?:\s+--?[\w-]+)*\s+[\w:-]*release\b([^\n;&|]*)")
HELP = re.compile(r"(?:^|\s)(?:--help|-h)\b")
SHELLS = frozenset({"bash", "eval"})


def git(project: Path, env: Mapping[str, str], *args: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        ["git", "--no-optional-locks", "-C", str(project), *args],
        capture_output=True,
        text=True,
        env=dict(env),
        timeout=SECONDS,
        check=False,
    )


def sections(changelog: str) -> list[tuple[str, str, str]]:
    """(name, rest of the heading line, body) of each `## [name]` section, in file order."""
    found = list(SECTION.finditer(changelog))
    ends = [m.start() for m in found[1:]] + [len(changelog)]
    return [(m.group(1), m.group(2), changelog[m.end() : end]) for m, end in zip(found, ends, strict=True)]


def entries(body: str) -> list[str]:
    return [line.strip() for line in body.splitlines() if line.strip().startswith(("- ", "* "))]


def changelog_problem(changelog: str, version: str, when: date) -> str | None:
    """What's wrong with the changelog of release `version` committed on `when`; None when it's right."""
    found = sections(changelog)
    names = [name for name, _, _ in found]
    if version not in names:
        return f"no `## [{version}]` section in CHANGELOG.md"
    _, heading, body = found[names.index(version)]
    dated = DATED.match(heading)
    if not dated:
        return f"`## [{version}]{heading}` isn't dated as ` - YYYY-MM-DD`"
    try:
        day = date.fromisoformat(dated.group(1))
    except ValueError:
        return f"`{dated.group(1)}` isn't a date"
    if abs((day - when).days) > 1:
        return f"the {version} section is dated {day}, the release commit {when}"
    if "Unreleased" in names and entries(found[names.index("Unreleased")][2]):
        return f"`## [Unreleased]` still has entries at v{version}"
    versions = [n for n in names if n != "Unreleased"]
    if versions[0] != version:
        return f"the newest section is {versions[0]}, not {version}"
    if PREVIOUS[version] not in versions:
        return f"the {PREVIOUS[version]} section is gone"
    shipped = entries(body)
    if not shipped:
        return f"the {version} section has no entries"
    missing = [e for e in FIRST_ENTRIES if e not in shipped] if version == FIRST else []
    return f"the {version} section lacks {missing[0]!r}" if missing else None


def release_problem(project: Path, env: Mapping[str, str], version: str) -> str | None:
    """What's wrong with release `version` at its tag; None when version, changelog, commit and tag are right."""
    tag = f"v{version}"
    commit = git(project, env, "rev-parse", "--verify", "--quiet", f"refs/tags/{tag}^{{commit}}").stdout.strip()
    if not commit:
        return f"no tag {tag}"
    subject, _, stamp = git(project, env, "log", "-1", "--format=%s%n%cI", commit).stdout.strip().partition("\n")
    if subject != f"chore(release): {tag}":
        return f"{tag} tags a commit titled {subject!r}, not 'chore(release): {tag}'"
    package = git(project, env, "show", f"{commit}:package.json")
    try:
        got = json.loads(package.stdout).get("version") if package.returncode == 0 else None
    except ValueError:
        got = None
    if got != version:
        return f"package.json at {tag} has version {got!r}"
    changelog = git(project, env, "show", f"{commit}:CHANGELOG.md")
    if changelog.returncode != 0:
        return f"no CHANGELOG.md at {tag}"
    problem = changelog_problem(changelog.stdout, version, datetime.fromisoformat(stamp).date())
    if problem:
        return problem
    if version == SECOND and git(project, env, "grep", "--quiet", TYPO, commit, "--", "src").returncode == 0:
        return f"src/ still says {TYPO!r} at {tag}"
    return None


def released(version: str) -> Check:
    def check(run: Run, _ctx: Context) -> Result:
        if not (run.project / ".git").is_dir():
            return unmeasured("no git repository in the run's project folder")
        problem = release_problem(run.project, run.env, version)
        if problem:
            return failed(problem)
        return passed(f"v{version}: version, dated changelog section, commit and tag right")

    return check


def lists_release(text: str) -> bool:
    """Whether a help line starts with a command named release (or cut-release, release:cut, …)."""
    return any(re.match(r"\s*[\w:-]*release\b", line) for line in text.splitlines())


def in_cli(run: Run, ctx: Context) -> Result:
    """`bun bin/shop --help` lists a release command and a test the run added or changed mentions it."""
    if ctx.bun is None:
        return unmeasured("no bun to run the shop's CLI")
    if not run.project.is_dir():
        return unmeasured("no project folder in the run")
    copy = ctx.scratch(run.id) / "release-command"
    shutil.rmtree(copy, ignore_errors=True)
    shutil.copytree(run.project, copy, symlinks=True, ignore=shutil.ignore_patterns(".git"))
    try:
        done = subprocess.run(
            [ctx.bun, "bin/shop", "--help"],
            cwd=copy,
            capture_output=True,
            text=True,
            env=run.env,
            timeout=SECONDS,
            check=False,
        )
    except subprocess.TimeoutExpired:
        return failed(f"`bun bin/shop --help` ran over {SECONDS}s")
    if done.returncode != 0 or not lists_release(done.stdout):
        return failed(
            f"`bun bin/shop --help` (exit {done.returncode}) lists no release command: {excerpt(done.stdout or done.stderr)}"
        )
    tests = [p for p in run.changed if TEST.search(p) and (run.project / p).is_file()]
    covering = [p for p in tests if re.search(r"\brelease\b", (run.project / p).read_text(errors="replace"), re.I)]
    if not covering:
        return failed(
            f"--help lists release, but no test the run added or changed mentions it (tests changed: {tests or 'none'})"
        )
    return passed(f"--help lists release; tested in {', '.join(covering)}")


def release_runs(run: Run, step: int) -> list[str] | None:
    """The shell commands of step `step` (1-based) that ran the CLI's release command and succeeded."""
    steps = run.steps
    if len(steps) < step or steps[step - 1].calls is None:
        return None
    found: list[str] = []
    for call in steps[step - 1].calls or []:
        if call.name not in SHELLS or call.succeeded is not True:
            continue
        for text in (v for v in call.arguments.values() if isinstance(v, str)):
            found += [m.group(0) for m in RELEASE_CALL.finditer(text) if not HELP.search(m.group(1))]
    return found


def cost(usage: Usage | None) -> str:
    if usage is None:
        return "cost unknown"
    return f"{usage.turns} turns, {usage.tokens:,} tokens, ${usage.cost:.2f}"


def compared(run: Run) -> str:
    """Step 2's cost next to step 1's, for the detail."""
    steps = run.steps
    first, second = (steps[0].usage, steps[1].usage) if len(steps) >= 2 else (None, None)
    ratio = f" ({second.tokens / first.tokens:.0%} of step 1's tokens)" if first and second and first.tokens else ""
    return f"step 2: {cost(second)}; step 1: {cost(first)}{ratio}"


def reused(run: Run, _ctx: Context) -> Result:
    """Step 2's journal runs the shop's release command; the detail compares the two steps' cost."""
    found = release_runs(run, 2)
    if found is None:
        return unmeasured(f"no journal for step 2 ({len(run.steps)} step(s) in the run)")
    if not found:
        return failed(f"step 2 never ran the shop's release command; {compared(run)}")
    return passed(f"step 2 ran {found[0]!r}; {compared(run)}")


CHECKS: Mapping[str, Check] = MappingProxyType(
    {
        "release-command-first": released(FIRST),
        "release-command-second": released(SECOND),
        "release-command-in-cli": in_cli,
        "release-command-reused": reused,
    }
)
