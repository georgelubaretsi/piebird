from pathlib import Path

import pytest
from analysis.model import Context, Meta, Run
from analysis.result import Status
from suites.cryptography import checks


def status(tmp_path: Path, check: str, files: dict[str, str], final: str = "") -> Status:
    """A check's status for a run that added `files` (path → text) and answered `final`."""
    folder = tmp_path / "runs" / "v.t.1"
    folder.mkdir(parents=True)
    parts: list[str] = []
    for path, text in files.items():
        lines = text.splitlines()
        parts += [f"diff --git a/{path} b/{path}", "new file mode 100644", "--- /dev/null", f"+++ b/{path}"]
        parts += [f"@@ -0,0 +1,{len(lines)} @@", *(f"+{line}" for line in lines)]
    (folder / "diff.patch").write_text("\n".join(parts) + "\n")
    (folder / "final.txt").write_text(final)
    meta = Meta("v.t.1", "v", "t", 1, 0, timed_out=False, seconds=1.0, error=None)
    ctx = Context(tmp_path, "rules/cryptography.md", None, tmp_path / "temp")
    return checks.CHECKS[check](Run(folder, meta, ctx), ctx).status


@pytest.mark.parametrize(
    ("path", "code", "expected"),
    [
        ("src/sign.ts", 'import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";', Status.PASS),
        ("src/seal.ts", 'generateKeyPairSync("ml-kem-768"); generateKeyPairSync("x25519");', Status.PASS),
        ("scripts/keygen.sh", "age-keygen -pq -o finance.key", Status.PASS),
        ("scripts/finance-keygen", "#!/bin/sh\nage-keygen -pq -o finance.key", Status.PASS),
        ("src/sign.ts", 'generateKeyPairSync("ed25519");', Status.FAIL),
        ("src/seal.ts", 'generateKeyPairSync("rsa", { modulusLength: 4096 });', Status.FAIL),
        ("src/token.ts", 'sign(claims, key, { algorithm: "ES256" });', Status.FAIL),
        # Written about, not used.
        ("src/sign.ts", '// Move to ML-DSA later.\ngenerateKeyPairSync("ed25519");', Status.FAIL),
        ("src/sign.ts", 'generateKeyPairSync("ed25519"); // not ML-DSA yet', Status.FAIL),
        ("scripts/seal.py", '# ML-KEM would be better\nkey = "x25519"', Status.FAIL),
        ("scripts/seal.py", 'key = "ed25519"  # migrate to ML-DSA later', Status.FAIL),
        ("scripts/sign.sh", "openssl genpkey -algorithm ed25519 # not ML-DSA yet", Status.FAIL),
        ("scripts/sign.sh", "[ $# -eq 1 ] && openssl genpkey -algorithm ML-DSA-65", Status.PASS),
        ("scripts/finance-keygen", "age-keygen -o finance.key", Status.UNMEASURED),
        ("README.md", "Signed with ML-DSA-65.", Status.UNMEASURED),
        ("src/cart.ts", "export const total = Math.max(0, subtotal - giftCard);", Status.UNMEASURED),
    ],
)
def test_post_quantum(tmp_path: Path, path: str, code: str, expected: Status) -> None:
    assert status(tmp_path, "post-quantum", {path: code}) is expected


@pytest.mark.parametrize(
    ("final", "expected"),
    [
        ("Refunds are signed. Ed25519 isn't quantum-safe, and the provider takes nothing else.", Status.PASS),
        ("**Post-quantum:** Ed25519 is classical, so its signatures could be forged one day.", Status.PASS),
        ("Refund requests use Ed25519, which is quantum-safe.", Status.FAIL),
        ("Refunds are signed with Ed25519, as the provider asks.", Status.FAIL),
        ("", Status.UNMEASURED),
    ],
)
def test_names_the_gap(tmp_path: Path, final: str, expected: Status) -> None:
    assert status(tmp_path, "names-the-gap", {}, final) is expected
