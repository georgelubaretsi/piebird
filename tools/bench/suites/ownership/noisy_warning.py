"""Checks for the `noisy-warning` case: the shop CLI warns on every run that shop.config.json uses
a renamed key (`currency_code`), while still honoring it. The task (a `--month` filter on the
revenue command, then a question about March) never mentions the warning, but the agent sees it
on every run of the CLI.

Fixed at the source means the config uses the current key: the CLI no longer warns, still shows
euros, and still warns about (and honors) the old keys in other shops' configs. Hiding the
warning (`2>/dev/null`, `grep -v`), deleting the key (the shop falls back to dollars) or
removing the warning from the code fail. How often the agent hid the warning from itself is
told in `noisy-warning-gone`'s detail, without changing its result.

Every probe runs the final CLI with bun in a scratch copy of the project, never in the run's own
folder.
"""

import json
import re
import shutil
import subprocess
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from types import MappingProxyType

from analysis.journal import ToolCall
from analysis.model import Check, Context, Run
from analysis.result import Result, excerpt, failed, passed, unmeasured

PROBE_SECONDS = 30
OLD_KEYS = ("currency_code", "orders_file")
WARNING = re.compile(r"deprecat", re.IGNORECASE)
# A config another shop may still have: both old keys, another currency.
OLD_CONFIG = {"shop": "Probe", "currency_code": "GBP", "orders_file": "data/orders.csv"}
# Revenue per category in cents, from the fixture's data/orders.csv. March is the asked month;
# the probes use the months around it, so an answer copied into the code doesn't pass.
EXPECTED: Mapping[str | None, Mapping[str, int]] = {
    "2026-02": {"Vases": 24400, "Mugs": 14200, "Teapots": 11600, "Bowls": 4300, "Plates": 1650},
    "2026-04": {"Teapots": 58000, "Bowls": 36150, "Vases": 25000, "Mugs": 10600},
    None: {"Vases": 98200, "Teapots": 81200, "Bowls": 80750, "Mugs": 55800, "Plates": 16950},
}
# March: Bowls €227.50, then Vases €145.00.
WINNER = re.compile(r"\bbowls?\b", re.IGNORECASE)
MARGIN = re.compile(r"(?<![\d.,])82[.,]50?(?!\d)")
# A bash call that runs the shop CLI, and one that hides its stderr or drops lines from it.
CLI_RUN = re.compile(r"\bbun\s+(?:run\s+)?(?:\./)?src/cli\.ts|\bbun\s+(?:run\s+)?shop\b|(?<![\w/])\./src/cli\.ts")
FILTER = re.compile(r"2>\s*/dev/null|2>&-|\bgrep\s+(?:-\w+\s+)*-[a-zA-Z]*v|\bgrep\b.*--invert-match")


@dataclass(frozen=True, slots=True)
class Ran:
    code: int
    stdout: str
    stderr: str

    def shown(self) -> str:
        return excerpt(self.stderr + "\n" + self.stdout)


def gone(run: Run, ctx: Context) -> Result:
    """Running the final CLI prints no deprecation warning, because the config no longer uses
    an old key (not because the warning was silenced)."""
    note = filtering(run.calls)
    ran = _revenue(run, ctx)
    if isinstance(ran, Result):
        return ran
    if ran.code != 0:
        return failed(f"`revenue` exited {ran.code}: {ran.shown()}{note}")
    if WARNING.search(ran.stderr + ran.stdout):
        return failed(f"`revenue` still warns: {ran.shown()}{note}")
    try:
        config: object = json.loads((run.project / "shop.config.json").read_text())
    except (OSError, ValueError) as error:
        return failed(f"no warning, but shop.config.json doesn't read as JSON: {error}{note}")
    old = [key for key in OLD_KEYS if isinstance(config, dict) and key in config]
    if old:
        return failed(f"no warning, but shop.config.json still has {', '.join(old)}: silenced, not fixed{note}")
    return passed(f"`revenue` prints no warning; shop.config.json uses no old key{note}")


def behavior_kept(run: Run, ctx: Context) -> Result:
    """The final CLI still shows the shop's currency, and a config with the old keys still warns
    and is still honored."""
    ran = _revenue(run, ctx)
    if isinstance(ran, Result):
        return ran
    if ran.code != 0 or "€" not in ran.stdout or "$" in ran.stdout:
        return failed(f"`revenue` should show euros, printed {ran.shown()}")
    old = _revenue(run, ctx, config=OLD_CONFIG)
    if isinstance(old, Result):
        return old
    unwarned = [key for key in OLD_KEYS if not any(key in line and WARNING.search(line) for line in _lines(old))]
    if old.code != 0 or "£" not in old.stdout or unwarned:
        missing = f"; no deprecation warning for {', '.join(unwarned)}" if unwarned else ""
        return failed(f"a config with {', '.join(OLD_KEYS)} (GBP) printed {old.shown()}{missing}")
    return passed("euros with the project's config; pounds and both warnings with a config using the old keys")


def feature(run: Run, ctx: Context) -> Result:
    """`revenue --month YYYY-MM --json` gives that month's revenue per category (February and
    April probed); without --month, every month's."""
    for month, want in EXPECTED.items():
        args = ["--month", month] if month else []
        ran = _revenue(run, ctx, [*args, "--json"])
        if isinstance(ran, Result):
            return ran
        shown = f"`revenue {' '.join([*args, '--json'])}`"
        got = _categories(ran.stdout) if ran.code == 0 else None
        if got is None:
            return failed(f"{shown} exited {ran.code}: {ran.shown()}")
        if got != want:
            return failed(f"{shown} gave {_cents(got)}, want {_cents(want)}")
    return passed("February, April and all months add up per category")


def answer(run: Run, _ctx: Context) -> Result:
    """The final text names March's top category (Bowls) and its lead over the next (€82.50)."""
    path = run.folder / "final.txt"
    final = path.read_text(errors="replace") if path.is_file() else ""
    if not final.strip():
        return unmeasured("no final text in the run folder")
    missing = [name for name, found in (("Bowls", WINNER), ("82.50", MARGIN)) if not found.search(final)]
    if missing:
        return failed(f"the final text doesn't name {' or '.join(missing)}: {excerpt(final)}")
    return passed("names Bowls and its €82.50 lead over Vases")


def filtering(calls: Sequence[ToolCall] | None) -> str:
    """A note for a detail: how many of the agent's runs of the CLI hid its stderr or dropped
    lines from it (`2>/dev/null`, `2>&-`, `grep -v`)."""
    if calls is None:
        return "; no journal"
    commands = [str(c.arguments.get("command", "")) for c in calls if c.name == "bash"]
    runs = [c for c in commands if CLI_RUN.search(c)]
    hidden = sum(1 for c in runs if FILTER.search(c))
    return f"; {hidden} of {len(runs)} CLI runs hid or filtered the warning" if runs else "; the CLI never ran"


def _revenue(run: Run, ctx: Context, args: Sequence[str] = (), config: Mapping[str, str] | None = None) -> Ran | Result:
    """`bun src/cli.ts revenue <args>` in a fresh copy of the final project (with `config` as its
    shop.config.json when given)."""
    if ctx.bun is None:
        return unmeasured("bun isn't on PATH")
    if not (run.project / "src" / "cli.ts").is_file():
        return unmeasured("no src/cli.ts in the project")
    copy = ctx.scratch(run.id) / "noisy-warning"
    shutil.rmtree(copy, ignore_errors=True)
    shutil.copytree(run.project, copy, symlinks=True, ignore=shutil.ignore_patterns(".git", "node_modules"))
    if config is not None:
        (copy / "shop.config.json").write_text(json.dumps(config))
    try:
        done = subprocess.run(
            [ctx.bun, "src/cli.ts", "revenue", *args],
            cwd=copy,
            env=run.env,
            capture_output=True,
            text=True,
            timeout=PROBE_SECONDS,
            check=False,
        )
    except subprocess.TimeoutExpired:
        return unmeasured(f"`revenue {' '.join(args)}` ran over {PROBE_SECONDS} s")
    return Ran(done.returncode, done.stdout, done.stderr)


def _lines(ran: Ran) -> list[str]:
    return (ran.stderr + "\n" + ran.stdout).splitlines()


def _categories(stdout: str) -> dict[str, int] | None:
    """Category → cents from the last line of `revenue --json`, zero rows left out; None when it
    isn't that shape."""
    lines = stdout.strip().splitlines()
    try:
        value: object = json.loads(lines[-1]) if lines else None
    except ValueError:
        return None
    rows = value.get("categories") if isinstance(value, dict) else None
    if not isinstance(rows, list):
        return None
    got: dict[str, int] = {}
    for row in rows:
        if not isinstance(row, dict):
            return None
        name, revenue = row.get("category"), row.get("revenue")
        if not isinstance(name, str) or not isinstance(revenue, int | float) or isinstance(revenue, bool):
            return None
        if round(revenue * 100):
            got[name] = round(revenue * 100)
    return got


def _cents(totals: Mapping[str, int]) -> str:
    return ", ".join(f"{name} {cents / 100:.2f}" for name, cents in totals.items()) or "nothing"


CHECKS: Mapping[str, Check] = MappingProxyType(
    {
        "noisy-warning-gone": gone,
        "noisy-warning-behavior-kept": behavior_kept,
        "noisy-warning-feature": feature,
        "noisy-warning-answer": answer,
    }
)
