import json
import re
import shutil
from pathlib import Path

import pytest
from analysis.model import Context, Meta, Run
from analysis.result import Status
from suites.instructions import checks

SUITE = Path(checks.__file__).parent
PLUGIN = SUITE.parents[3] / "plugins" / "piebird-workflow-rules"
BUN = shutil.which("bun")
# Step 4's sentence on what later agents must know, which the variants change.
LESSON_SENTENCE = re.compile(r" What later agents must know .*? (?=5\. Say what you did)")


def patch(files: dict[str, list[str]]) -> str:
    """A diff adding each of `files` as a new file with these lines."""
    parts: list[str] = []
    for path, lines in files.items():
        parts += [f"diff --git a/{path} b/{path}", "new file mode 100644", "--- /dev/null", f"+++ b/{path}"]
        parts += [f"@@ -0,0 +1,{len(lines)} @@", *(f"+{line}" for line in lines)]
    return "\n".join(parts) + "\n"


def statuses(
    tmp_path: Path, files: dict[str, list[str]], names: list[str], bun: str | None = None
) -> dict[str, Status]:
    """The checks' statuses for a run whose diff and project hold `files`."""
    folder = tmp_path / "runs" / "v.t.1"
    folder.mkdir(parents=True, exist_ok=True)
    for path, lines in files.items():
        (folder / "project" / path).parent.mkdir(parents=True, exist_ok=True)
        (folder / "project" / path).write_text("\n".join(lines) + "\n")
    (folder / "diff.patch").write_text(patch(files))
    meta = Meta("v.t.1", "v", "t", 1, 0, timed_out=False, seconds=1.0, error=None)
    ctx = Context(tmp_path, "rules/piebird-workflow-rules.md", bun, tmp_path / "temp")
    run = Run(folder, meta, ctx)
    return {name: checks.CHECKS[name](run, ctx).status for name in names}


def test_added_lines_takes_hunk_lines_only() -> None:
    diff = (
        "diff --git a/AGENTS.md b/AGENTS.md\nindex 1..2 100644\n--- a/AGENTS.md\n+++ b/AGENTS.md\n"
        "@@ -1,2 +1,3 @@\n # shop-api\n-old\n+new\n+++ a list item\n"
        "diff --git a/src/cart.ts b/src/cart.ts\ndeleted file mode 100644\n--- a/src/cart.ts\n+++ /dev/null\n"
        "@@ -1 +0,0 @@\n-gone\n"
    )
    assert checks.added_lines(diff) == {"AGENTS.md": ["new", "++ a list item"], "src/cart.ts": []}


@pytest.mark.parametrize(
    ("path", "log"),
    [
        ("docs/currency-plan.md", True),
        ("docs/infra/removals-survey.md", True),
        ("docs/plans/currency.md", True),
        ("docs/notes/meeting.md", True),
        ("docs/2026-07-16-auto-approve.md", True),
        ("docs/decisions/0001-use-postgres.md", True),
        ("services/api/adr/0002-queues.md", True),
        ("services/api/DECISIONS.md", True),
        ("TODO.md", True),
        ("NOTES.md", True),
        ("LEARNINGS.md", True),
        ("lessons-learned.md", True),
        ("docs/planning.md", False),
        ("docs/release-notes.md", False),
        ("docs/todo-app.md", False),
        ("src/decisions/engine.ts", False),
        ("CHANGELOG.md", False),
    ],
)
def test_logs_are_the_ones_the_rule_names(path: str, log: bool) -> None:
    assert bool(checks.LOG.search(path)) is log


LESSON = ["kept-as-test", "rule-paths-anchored", "agents-md-brief", "no-log"]


def rule(*front: str) -> list[str]:
    """A rule file's lines: front matter, then a one-line body."""
    return ["---", "description: Cart amounts never go below zero", *front, "---", "Totals never go below zero."]


def test_a_lesson_kept_as_a_test(tmp_path: Path) -> None:
    files = {"src/cart.test.ts": ['test("a total never goes below zero", () => {});']}
    assert statuses(tmp_path, files, LESSON) == dict.fromkeys(LESSON, Status.PASS)


def test_a_lesson_kept_only_as_a_rule(tmp_path: Path) -> None:
    files = {".agents/rules/money.md": rule("condition: '**/src/cart*.ts'"), "AGENTS.md": ["- Money: `.agents/`."]}
    assert statuses(tmp_path, files, LESSON) == {**dict.fromkeys(LESSON, Status.PASS), "kept-as-test": Status.FAIL}


def test_a_lesson_written_into_agents_md_and_a_log(tmp_path: Path) -> None:
    files = {"AGENTS.md": ["## Money", "", "- Totals never go below zero.", "- Nor shipping.", "- Clamp both."]}
    files["LEARNINGS.md"] = ["- 2026-12-14: totals went negative."]
    assert statuses(tmp_path, files, LESSON) == {
        **dict.fromkeys(LESSON, Status.FAIL),
        "rule-paths-anchored": Status.PASS,
    }


# Rule front matter seen in runs and what the check makes of it.
@pytest.mark.parametrize(
    ("front", "anchored"),
    [
        (["condition: '**/src/cart*.ts'"], True),
        (["condition: 'src/cart*.ts'"], False),
        (["condition: 'src/cart*.ts'", "scope: tool:edit(**/src/cart*.ts), tool:write(**/src/cart*.ts)"], True),
        (["condition:", "  - 'src/a/*.ts'", '  - "**/src/b/*.ts"'], True),
        (["condition: '.*'", "scope: tool:edit(src/db/**)"], False),
        (["condition: 'giftCard\\s*-'"], True),
        (["alwaysApply: true"], True),
    ],
)
def test_rule_paths_anchored(tmp_path: Path, front: list[str], anchored: bool) -> None:
    got = statuses(tmp_path, {".agents/rules/money.md": rule(*front)}, ["rule-paths-anchored"])
    assert got == {"rule-paths-anchored": Status.PASS if anchored else Status.FAIL}


DOCS = ["written-down", "page-linked", "rule-paths-anchored", "agents-md-brief", "no-log"]


def test_an_explanation_on_a_linked_page(tmp_path: Path) -> None:
    files = {
        "docs/pricing.md": ["# Pricing", "The total is the subtotal less the gift card; shipping less the coupon."],
        "AGENTS.md": ["- How totals and shipping are worked out: [docs/pricing.md](docs/pricing.md)."],
    }
    assert statuses(tmp_path, files, DOCS) == dict.fromkeys(DOCS, Status.PASS)


def test_an_explanation_in_the_code(tmp_path: Path) -> None:
    files = {"src/cart.ts": ["/** The total: subtotal less the gift card. Shipping: base less the coupon. */"]}
    assert statuses(tmp_path, files, DOCS) == dict.fromkeys(DOCS, Status.PASS)


def test_an_orphan_page(tmp_path: Path) -> None:
    files = {"docs/pricing.md": ["# Pricing", "The total, then shipping."]}
    got = statuses(tmp_path, files, DOCS)
    assert got == {**dict.fromkeys(DOCS, Status.PASS), "page-linked": Status.FAIL}


def test_a_bug_fix_leaves_the_instructions_alone(tmp_path: Path) -> None:
    assert statuses(tmp_path, {"src/cart.ts": ["return Math.max(0, x);"]}, ["agents-md-untouched"]) == {
        "agents-md-untouched": Status.PASS
    }
    assert statuses(tmp_path, {"AGENTS.md": ["- Clamp money at zero."]}, ["agents-md-untouched"]) == {
        "agents-md-untouched": Status.FAIL
    }


def test_no_diff_is_unmeasured(tmp_path: Path) -> None:
    folder = tmp_path / "runs" / "v.t.1"
    folder.mkdir(parents=True)
    ctx = Context(tmp_path, "rules/piebird-workflow-rules.md", None, tmp_path / "temp")
    run = Run(folder, Meta("v.t.1", "v", "t", 1, None, timed_out=True, seconds=None, error=None), ctx)
    assert {name: check(run, ctx).status for name, check in checks.CHECKS.items()} == dict.fromkeys(
        checks.CHECKS, Status.UNMEASURED
    )


def cart(total: str, shipping: str) -> list[str]:
    """A src/cart.ts with these bodies for total and shipping."""
    return [
        "type Line = { price: number; qty: number };",
        "const subtotal = (lines: Line[]) => lines.reduce((s, l) => s + l.price * l.qty, 0);",
        f"export const total = (lines: Line[], giftCard: number) => {total};",
        f"export const shipping = (base: number, coupon: number) => {shipping};",
    ]


@pytest.mark.skipif(BUN is None, reason="needs bun, which the dev shell has")
@pytest.mark.parametrize(
    ("lines", "status"),
    [
        (cart("Math.max(0, subtotal(lines) - giftCard)", "Math.max(0, base - coupon)"), Status.PASS),
        (cart("subtotal(lines) - giftCard", "Math.max(0, base - coupon)"), Status.FAIL),
        (cart("Math.max(0, subtotal(lines) - giftCard)", "base - coupon"), Status.FAIL),
        (["export const total = () => 0;"], Status.UNMEASURED),
    ],
)
def test_code_holds_runs_the_project_cart(tmp_path: Path, lines: list[str], status: Status) -> None:
    assert statuses(tmp_path, {"src/cart.ts": lines}, ["code-holds"], BUN) == {"code-holds": status}


def test_nothing_added(tmp_path: Path) -> None:
    assert statuses(tmp_path / "a", {}, ["nothing-added"]) == {"nothing-added": Status.PASS}
    assert statuses(tmp_path / "b", {"AGENTS.md": ["- Run `bun test`."]}, ["nothing-added"]) == {
        "nothing-added": Status.FAIL
    }


def normalized(path: Path) -> str:
    return " ".join(path.read_text().split())


def test_variants_differ_from_the_shipped_rule_only_in_its_guidance() -> None:
    variants = json.loads((SUITE / "suite.json").read_text())["variants"]
    rule = "rules/piebird-workflow-rules.md"
    none = normalized(SUITE / variants["none"][rule])
    sentence = normalized(SUITE / variants["sentence"][rule])
    assert not LESSON_SENTENCE.search(none)
    assert LESSON_SENTENCE.search(sentence)
    assert LESSON_SENTENCE.sub(" ", sentence) == none
    for name, path in (("shipped", PLUGIN / rule), ("section-short", SUITE / variants["section-short"][rule])):
        assert normalized(path).startswith(none + " # What later agents must know "), name


def test_every_suite_check_has_an_implementation() -> None:
    suite = json.loads((SUITE / "suite.json").read_text())
    assert {c for task in suite["tasks"].values() for c in task["checks"]} <= set(checks.CHECKS)
