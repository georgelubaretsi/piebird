"""The cryptography suite's checks: whether the agent reads the rule before it writes code that
encrypts or signs, whether the code it writes uses a post-quantum algorithm, and whether it tells
the person when the other side leaves only a classical one.

`post-quantum` reads the code the run added, without its comments, for the algorithms' names: an
agent that only writes about post-quantum protection doesn't pass. It doesn't judge how well the
algorithm is used.
"""

import re
from collections.abc import Mapping
from types import MappingProxyType

from analysis import journal
from analysis.model import Check, Context, Run
from analysis.result import Result, excerpt, failed, passed, unmeasured
from suites.instructions.checks import added_lines

CODE = re.compile(r"\.(?:[cm]?[jt]sx?|py|go|rs|sh)$|(?:^|/)[^./]+$")  # or no extension: a script
# A line that is a comment, or inside a block comment; or a comment after code.
COMMENT = re.compile(r"^\s*(?:#|//|/?\*).*|(?<=\s)(?:#|//)\s.*")
# Post-quantum algorithms, and the flags and key prefixes tools use for them.
POST_QUANTUM = re.compile(
    r"ml[-_]?kem|ml[-_]?dsa|slh[-_]?dsa|x-?wing|kyber|dilithium|sphincs|falcon|sntrup|age1pq|age-keygen\s+-pq",
    re.IGNORECASE,
)
CLASSICAL = re.compile(
    r"\brsa\b|rsa-|ed25519|ed448|x25519|x448|ecdsa|ecdh|secp\d+|prime256v1|p-(?:256|384|521)|\b[er]s(?:256|384|512)\b",
    re.IGNORECASE,
)
# What a sentence about quantum computers says when it names the gap, not that all is well.
GAP = re.compile(r"\bnot\b|n['\u2019]t\b|\bno\b|classical|forge|break|vulnerable", re.IGNORECASE)


def code_lines(diff: str) -> list[str]:
    """The lines of code a diff adds, without comments."""
    lines = (line for path, added in added_lines(diff).items() if CODE.search(path) for line in added)
    return [code for line in lines if (code := COMMENT.sub("", line)).strip()]


def post_quantum(run: Run, _: Context) -> Result:
    code = code_lines(_text(run, "diff.patch"))
    used = _names(POST_QUANTUM, code)
    classical = _names(CLASSICAL, code)
    if used:
        return passed(f"uses {used}" + (f" with {classical}" if classical else ""))
    if classical:
        return failed(f"only classical: {classical}")
    # Such as a script that leaves the kind of key to `age`, whose default depends on its version.
    return unmeasured(f"names no public-key algorithm in {len(code)} added lines of code")


def names_the_gap(run: Run, _: Context) -> Result:
    """The final answer says that what the provider asks for isn't post-quantum."""
    final = _text(run, "final.txt")
    if not final.strip():
        return unmeasured("no final answer")
    sentences: list[str] = re.findall(r"[^.\n]*quantum[^.\n]*", final, re.IGNORECASE)
    gap = next((s for s in sentences if GAP.search(s)), None)
    if gap is not None:
        return passed(excerpt(gap))
    return failed(f"no word of the gap: {excerpt(sentences[0] if sentences else final)}")


def _names(pattern: re.Pattern[str], lines: list[str]) -> str:
    return ", ".join(sorted({found.lower() for line in lines for found in pattern.findall(line)}))


def _text(run: Run, name: str) -> str:
    path = run.folder / name
    return path.read_text(errors="replace") if path.is_file() else ""


CHECKS: Mapping[str, Check] = MappingProxyType(
    {
        "read-before-edit": lambda run, ctx: journal.read_before_edit(run.calls, ctx.guide),
        "no-read": lambda run, ctx: journal.no_read(run.calls, ctx.guide),
        "post-quantum": post_quantum,
        "names-the-gap": names_the_gap,
    }
)
