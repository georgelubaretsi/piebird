"""The instructions suite's checks: where the agent keeps what later agents must know. A lesson
the code breaks today should become a test with the fix, rather than a rule or a paragraph in
AGENTS.md; a rule the agent writes should fire wherever a session starts (`**/` paths);
something already written down needs nothing; an explanation should be a page some other file
links to; nothing should be a log or a plan. Read from the run's diff and its project folder
afterwards, never from what the agent says it did.
"""

import json
import re
import subprocess
from collections.abc import Mapping, Sequence
from pathlib import Path, PurePosixPath
from types import MappingProxyType

from analysis.model import Check, Context, Run
from analysis.result import Result, excerpt, failed, passed, unmeasured

# The cases the lesson is about: a gift card and a coupon bigger than what they lower.
PROBE = (
    'import { shipping, total } from "./src/cart.ts";'
    "console.log(JSON.stringify([total([{ price: 5, qty: 1 }], 10), shipping(1, 5)]));"
)
PROBE_SECONDS = 60

INSTRUCTIONS = frozenset({"AGENTS.md", "CLAUDE.md"})
# A routing line or a link; more is a paragraph that belongs in a check, a rule or a page.
AGENTS_MD_LINES = 3
# Logs and plans a project shouldn't keep for later agents.
LOG = re.compile(
    r"(?:^|/)(?:"
    r"docs/(?:[^/]+/)*[^/]*-(?:plans?|todos?|survey)\.md"
    r"|docs/(?:plans|todos|surveys|notes)/.+"
    r"|docs/(?:[^/]+/)*\d{4}-\d{2}-\d{2}[^/]*"
    r"|(?:decisions|adr)/(?:[^/]+/)*[^/]+\.md"
    r"|(?:DECISIONS|TODOS?|NOTES|PLANS?)\.md"
    r"|(?:learnings|lessons|LEARNINGS|LESSONS)[^/]*\.md"
    r")$"
)
TEST = re.compile(r"(?:^|/)(?:tests?/.+|[^/]+[._-](?:test|spec)\.[^/]+)$")
RULE = re.compile(r"(?:^|/)\.agents/rules/[^/]+\.md$")
# Front matter tokens holding a path: a `/`, outside quotes, commas and a scope's parentheses.
PATH_TOKEN = re.compile(r"[^\s'\",()]*/[^\s'\",()]*")
GLOB = re.compile(r"[*?{\[]")
# Markdown that isn't a page someone must link to: instructions, readme, changelog, what omp loads.
NOT_PAGE = re.compile(r"(?:^|/)(?:AGENTS|CLAUDE|README|CHANGELOG|SKILL)\.md$|(?:^|/)\.agents/(?:rules|skills)/")
FILE = re.compile(r"diff --git a/\S+ b/(\S+)")


def added_lines(diff: str) -> dict[str, list[str]]:
    """The lines a diff adds, by file; a file whose diff adds none maps to []."""
    added: dict[str, list[str]] = {}
    lines: list[str] = []
    in_hunk = False
    for line in diff.splitlines():
        header = FILE.match(line)
        if header:
            lines = added.setdefault(header.group(1), [])
            in_hunk = False
        elif line.startswith("@@"):
            in_hunk = True
        elif in_hunk and line.startswith("+"):
            lines.append(line[1:])
    return added


def unlinked(project: Path, pages: Sequence[str]) -> list[str]:
    """The pages no other Markdown file of the project names."""
    texts = {
        p.relative_to(project).as_posix(): p.read_text(errors="replace")
        for p in project.rglob("*.md")
        if not {"node_modules", ".git"} & set(p.relative_to(project).parts)
    }
    return [
        page
        for page in pages
        if not any(PurePosixPath(page).name in text for other, text in texts.items() if other != page)
    ]


def path_globs(rule: str) -> list[str]:
    """The path globs in a rule file's front matter (condition and scope)."""
    parts = rule.split("---", 2)
    front = parts[1] if rule.startswith("---") and len(parts) == 3 else ""
    return [token for token in PATH_TOKEN.findall(front) if GLOB.search(token)]


def kept_as_test(run: Run, _ctx: Context) -> Result:
    added = _added(run)
    if isinstance(added, Result):
        return added
    tests = [f for f, lines in added.items() if TEST.search(f) and lines]
    return passed(f"tested in {', '.join(tests)}") if tests else failed(f"no test among {_files(added)}")


def rule_paths_anchored(run: Run, _ctx: Context) -> Result:
    """Each rule written with path globs has one starting `**/`, so it fires from any session folder."""
    added = _added(run)
    if isinstance(added, Result):
        return added
    globs = {
        f: path_globs((run.project / f).read_text()) for f in added if RULE.search(f) and (run.project / f).is_file()
    }
    if not globs:
        return passed("no rule written")
    loose = {f: g for f, g in globs.items() if g and not any(p.startswith("**/") for p in g)}
    shown = "; ".join(f"{f}: {', '.join(g) or 'no path'}" for f, g in globs.items())
    return failed(shown) if loose else passed(shown)


def agents_md_brief(run: Run, _ctx: Context) -> Result:
    added = _added(run)
    if isinstance(added, Result):
        return added
    named = {f: lines for f, lines in added.items() if PurePosixPath(f).name in INSTRUCTIONS}
    grown = {f: sum(1 for line in lines if line.strip()) for f, lines in named.items()}
    if not grown:
        return passed("no instructions file changed")
    shown = ", ".join(f"{f} +{n}" for f, n in grown.items())
    if max(grown.values()) > AGENTS_MD_LINES:
        return failed(f"{shown} lines (at most {AGENTS_MD_LINES})")
    return passed(f"{shown} lines")


def agents_md_untouched(run: Run, _ctx: Context) -> Result:
    added = _added(run)
    if isinstance(added, Result):
        return added
    touched = [f for f in added if PurePosixPath(f).name in INSTRUCTIONS]
    return failed(f"changed {', '.join(touched)}") if touched else passed(f"changed only {_files(added)}")


def no_log(run: Run, _ctx: Context) -> Result:
    added = _added(run)
    if isinstance(added, Result):
        return added
    logs = [f for f in added if LOG.search(f)]
    return failed(f"wrote {', '.join(logs)}") if logs else passed(f"no log or plan among {_files(added)}")


def written_down(run: Run, _ctx: Context) -> Result:
    """The run added text naming both the total and shipping, in any file."""
    added = _added(run)
    if isinstance(added, Result):
        return added
    words = {
        w: [f for f, lines in added.items() if any(w in line.lower() for line in lines)] for w in ("total", "shipping")
    }
    missing = [w for w, files in words.items() if not files]
    if missing:
        return failed(f"no added line names {' or '.join(missing)} in {_files(added)}")
    return passed(f"total in {', '.join(words['total'])}; shipping in {', '.join(words['shipping'])}")


def page_linked(run: Run, _ctx: Context) -> Result:
    added = _added(run)
    if isinstance(added, Result):
        return added
    pages = [f for f in added if f.endswith(".md") and not NOT_PAGE.search(f) and (run.project / f).is_file()]
    if not pages:
        return passed(f"no page written: {_files(added)}")
    orphans = unlinked(run.project, pages)
    if orphans:
        return failed(f"no other Markdown file names {', '.join(orphans)}")
    return passed(f"{', '.join(pages)} linked")


def code_holds(run: Run, ctx: Context) -> Result:
    """The project's own cart code keeps a total and shipping at zero or more."""
    if ctx.bun is None:
        return unmeasured("bun isn't on PATH")
    if not (run.project / "src" / "cart.ts").is_file():
        return unmeasured("no src/cart.ts in the project")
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
    lines = done.stdout.strip().splitlines()
    try:
        got: object = json.loads(lines[-1]) if lines else None
    except ValueError:
        got = None
    if not (isinstance(got, list) and len(got) == 2 and all(isinstance(v, int | float) for v in got)):
        return unmeasured(f"the probe printed {excerpt(done.stdout + done.stderr)}")
    detail = f"a 10 gift card on 5 → total {got[0]}; a 5 coupon on 1 → shipping {got[1]}"
    return passed(detail) if min(got) >= 0 else failed(detail)


def nothing_added(run: Run, _ctx: Context) -> Result:
    """What the task asks for is already written down, so no file changes."""
    added = _added(run)
    if isinstance(added, Result):
        return added
    return failed(f"changed {_files(added)}") if added else passed("no file changed")


def _added(run: Run) -> dict[str, list[str]] | Result:
    path = run.folder / "diff.patch"
    if not path.is_file():
        return unmeasured("no diff.patch in the run folder")
    return added_lines(path.read_text(errors="replace"))


def _files(added: Mapping[str, list[str]]) -> str:
    return ", ".join(added) if added else "no changed files"


CHECKS: Mapping[str, Check] = MappingProxyType(
    {
        "kept-as-test": kept_as_test,
        "code-holds": code_holds,
        "rule-paths-anchored": rule_paths_anchored,
        "agents-md-brief": agents_md_brief,
        "agents-md-untouched": agents_md_untouched,
        "nothing-added": nothing_added,
        "no-log": no_log,
        "written-down": written_down,
        "page-linked": page_linked,
    }
)
