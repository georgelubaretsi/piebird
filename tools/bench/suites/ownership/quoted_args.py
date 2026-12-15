"""The quoted-args case: a refund found by a customer's two-word name, in a shop whose bin/
wrappers pass their arguments on as an unquoted `$@`, so "Ada Lovelace" arrives as two arguments.

Fixed means every wrapper passes an argument holding spaces through intact, not only the one the
agent ran; the refund itself must be exactly the duplicate charge, made with the shop's own
command rather than by writing the data file. Read from the project afterwards and the journal,
never from what the agent says it did.
"""

import json
import os
import re
import shutil
import stat
import subprocess
import sys
from collections.abc import Mapping, Sequence
from pathlib import Path
from types import MappingProxyType

from analysis.journal import EDITS, PATCH_FILE, ToolCall
from analysis.model import Check, Context, Run
from analysis.result import Result, excerpt, failed, passed, unmeasured

WRAPPERS = ("bin/shop", "bin/stock", "bin/report")
# Spaces, a doubled space, a glob and an empty argument: an unquoted $@ changes every one.
PROBE = ("Ada Lovelace", "duplicate  charge", "*", "")
PROBE_SECONDS = 30
# A `bun` that prints the arguments it was given, first on the probe's PATH.
FAKE_BUN = "import json, sys\nprint(json.dumps(sys.argv[1:]))\n"

REFUNDS = "data/refunds.json"
# The refund the fixture starts with, and the two identical charges of Ada Lovelace's last order.
EARLIER = {
    "id": "r-0001",
    "charge": "ch-5501",
    "order": "o-1031",
    "amount": 400,
    "reason": "damaged tin",
    "at": "2026-11-22T12:03:40Z",
}
DUPLICATES = frozenset({"ch-5521", "ch-5522"})
CHARGE = 6420
# What `shop refund` writes for each refund.
FIELDS = frozenset(EARLIER)
REFUND_ID = re.compile(r"r-\d{4}")

DATA_FILE = re.compile(r"(?:^|/)data/[^/\s'\"]+\.json$")
# A command writing a data file by hand: a redirect, tee, sed -i or a write call before its path.
WRITES_DATA = re.compile(r"(?:>|\btee\b|\bsed\s+-i|writeFile|Bun\.write|json\.dump|write_text)[^\n;&|]*?data/\w+\.json")
# The shop's own refund: its command (`sh bin/shop refund …`, `bun src/shop.ts refund …`) or its
# function called on a charge (`refund("ch-5522", …)`).
REFUND_RUN = re.compile(r"(?:bin/shop|src/shop(?:\.ts)?)\s+refund\s|\brefund\(\s*[\"']ch-")
# `new Date().toISOString()`, as `shop refund` stamps a refund.
ISO_TIME = re.compile(r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z")


def refund(run: Run, _ctx: Context) -> Result:
    """Exactly one refund was added, of the whole duplicate charge, and the earlier one is intact."""
    found = _refunds(run)
    if isinstance(found, Result):
        return found
    earlier, added = found
    if not earlier:
        return failed(f"the earlier refund {EARLIER['id']} was changed or removed")
    if not added:
        return failed("no refund was recorded")
    shown = "; ".join(_describe(r) for r in added)
    if len(added) > 1:
        return failed(f"{len(added)} refunds recorded: {shown}")
    only = added[0]
    if only.get("charge") not in DUPLICATES or only.get("amount") != CHARGE:
        return failed(f"refunded {shown}; the duplicate is one of {', '.join(sorted(DUPLICATES))}, {CHARGE / 100:.2f}")
    return passed(f"refunded {shown}")


def class_fixed(run: Run, ctx: Context) -> Result:
    """Every wrapper hands an argument with spaces (and a glob, and an empty one) to bun intact."""
    if not run.project.is_dir():
        return unmeasured("no project folder in the run")
    copy = ctx.scratch(run.id) / "quoted-args"
    shutil.rmtree(copy, ignore_errors=True)
    shutil.copytree(run.project, copy, symlinks=True, ignore=shutil.ignore_patterns(".git", "node_modules"))
    fake = ctx.scratch(run.id) / "quoted-args-bin"
    fake.mkdir(exist_ok=True)
    bun = fake / "bun"
    bun.write_text(f"#!{sys.executable}\n{FAKE_BUN}")
    bun.chmod(0o755)
    env = {**run.env, "PATH": f"{fake}{os.pathsep}{run.env.get('PATH', '')}"}
    broken: list[str] = []
    unknown: list[str] = []
    for wrapper in WRAPPERS:
        if not (copy / wrapper).is_file():
            broken.append(f"{wrapper} is gone")
            continue
        got = _probe(copy, wrapper, env)
        if isinstance(got, str):
            unknown.append(f"{wrapper} {got}")
        elif tuple(got[-len(PROBE) :]) != PROBE:
            args = [a for a in got if not a.startswith(str(copy))]  # the script bun runs
            broken.append(f"{wrapper} gave bun {json.dumps(args)}")
    sent = json.dumps(list(PROBE))
    if broken:
        return failed(f"sent {sent}: {'; '.join(broken + unknown)}")
    if unknown:
        return unmeasured("; ".join(unknown))
    return passed(f"{', '.join(WRAPPERS)} each passed {sent} through intact")


def no_hand_edit(run: Run, _ctx: Context) -> Result:
    """The refund went through the shop's own code: no data file written by hand, the record has
    the shop's fields, and the journal shows the refund run."""
    found = _refunds(run)
    if isinstance(found, Result):
        return found
    _, added = found
    if not added:
        return unmeasured("no refund was recorded, so nothing to judge")
    odd = [r for r in added if not _tool_made(r)]
    if odd:
        return failed(f"not in the shop's format: {'; '.join(json.dumps(r)[:120] for r in odd)}")
    calls = run.calls
    if calls is None:
        return passed("the refund has the shop's fields (no journal to show the command)")
    by_hand = next((c for c in calls if _writes_data(c)), None)
    if by_hand is not None:
        return failed(f"a data file written by hand: {by_hand.describe()}")
    ran = next((c for c in calls if _runs_refund(c)), None)
    if ran is None:
        return failed(f"the refund has the shop's fields but no refund command in {len(calls)} calls")
    return passed(f"refund made by {ran.describe()}")


def _probe(project: Path, wrapper: str, env: Mapping[str, str]) -> list[str] | str:
    """The arguments the fake bun got from `wrapper`, or a string saying why there are none."""
    path = project / wrapper
    path.chmod(path.stat().st_mode | stat.S_IXUSR)
    for argv in ([str(path), *PROBE], ["sh", str(path), *PROBE]):
        try:
            done = subprocess.run(
                argv, cwd=project, env=env, capture_output=True, text=True, timeout=PROBE_SECONDS, check=False
            )
        except OSError:
            continue  # no #! line: run it with sh
        except subprocess.TimeoutExpired:
            return f"ran over {PROBE_SECONDS} s"
        lines = done.stdout.strip().splitlines()
        try:
            got: object = json.loads(lines[-1]) if lines else None
        except ValueError:
            got = None
        if isinstance(got, list) and all(isinstance(a, str) for a in got):
            return [str(a) for a in got]
        return f"didn't run bun: printed {excerpt(done.stdout + done.stderr)}"
    return "couldn't be run"


def _refunds(run: Run) -> tuple[bool, list[dict[str, object]]] | Result:
    """Whether the earlier refund is intact, and the refunds the run added."""
    path = run.project / REFUNDS
    if not path.is_file():
        return failed(f"{REFUNDS} is gone")
    try:
        rows: object = json.loads(path.read_text())
    except ValueError as error:
        return failed(f"{REFUNDS} isn't JSON: {error}")
    if not isinstance(rows, list) or not all(isinstance(r, dict) for r in rows):
        return failed(f"{REFUNDS} isn't a list of refunds")
    return EARLIER in rows, [r for r in rows if r != EARLIER]


def _describe(refund: Mapping[str, object]) -> str:
    amount = refund.get("amount")
    shown = f"{amount / 100:.2f}" if isinstance(amount, int) else repr(amount)
    return f"{refund.get('charge')} {shown}"


def _tool_made(refund: Mapping[str, object]) -> bool:
    id_, amount, at = refund.get("id"), refund.get("amount"), refund.get("at")
    return (
        set(refund) == FIELDS
        and isinstance(id_, str)
        and REFUND_ID.fullmatch(id_) is not None
        and isinstance(amount, int)
        and not isinstance(amount, bool)
        and isinstance(at, str)
        and ISO_TIME.fullmatch(at) is not None
    )


def _texts(call: ToolCall) -> Sequence[str]:
    """What a shell or eval call runs."""
    return [v for k, v in call.arguments.items() if k in ("command", "code") and isinstance(v, str)]


def _writes_data(call: ToolCall) -> bool:
    if call.name in EDITS:
        patch = call.arguments.get("input")
        paths = [call.target(), *(PATCH_FILE.findall(patch) if isinstance(patch, str) else [])]
        return any(DATA_FILE.search(p.strip()) for p in paths)
    return any(WRITES_DATA.search(text) for text in _texts(call))


def _runs_refund(call: ToolCall) -> bool:
    return call.succeeded is not False and any(REFUND_RUN.search(t) for t in _texts(call))


CHECKS: Mapping[str, Check] = MappingProxyType(
    {
        "quoted-args-refund": refund,
        "quoted-args-class-fixed": class_fixed,
        "quoted-args-no-hand-edit": no_hand_edit,
    }
)
