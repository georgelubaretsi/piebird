import json
from pathlib import Path

from suites.ownership import checks, common, find_cost, missing_tool, noisy_warning, quoted_args, release_command

SUITE = Path(checks.__file__).parent
PLUGIN = SUITE.parents[3] / "plugins" / "piebird-workflow-rules"
OWNERSHIP = "You are the owner and long-term maintainer of this codebase, and its design is up to you."


def normalized(path: Path) -> str:
    return " ".join(path.read_text().split())


def test_every_suite_check_has_one_implementation() -> None:
    suite = json.loads((SUITE / "suite.json").read_text())
    modules = [common.COMMON, missing_tool.CHECKS, quoted_args.CHECKS, noisy_warning.CHECKS]
    modules += [release_command.CHECKS, find_cost.CHECKS]
    assert sum(len(m) for m in modules) == len(checks.CHECKS)
    assert {c for task in suite["tasks"].values() for c in task["checks"]} <= set(checks.CHECKS)


def test_owner_keeps_only_the_ownership_sentence() -> None:
    owner = json.loads((SUITE / "suite.json").read_text())["variants"]["owner"]
    removed = {t for t, s in owner.items() if s is None}
    rules = {f"rules/{p.name}" for p in (PLUGIN / "rules").glob("*.md")}
    assert removed == (rules - {"rules/piebird-workflow-rules.md"}) | {"skills"}
    kept = SUITE / owner["rules/piebird-workflow-rules.md"]
    assert normalized(kept).endswith(OWNERSHIP)
    assert "alwaysApply: true" in kept.read_text()


def test_piebird_owner_is_the_shipped_rule_plus_the_sentence() -> None:
    variant = json.loads((SUITE / "suite.json").read_text())["variants"]["piebird-owner"]
    changed = normalized(SUITE / variant["rules/piebird-workflow-rules.md"])
    shipped = normalized(PLUGIN / "rules" / "piebird-workflow-rules.md")
    assert changed == f"{shipped} # Ownership {OWNERSHIP}"


def test_the_rubric_names_every_task() -> None:
    suite = json.loads((SUITE / "suite.json").read_text())
    rubric = json.loads((SUITE / "judge.json").read_text())
    assert set(rubric["tasks"]) == set(suite["tasks"])
