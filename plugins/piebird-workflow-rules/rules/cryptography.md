---
description: Post-quantum by default - you MUST read this before choosing or changing anything that encrypts, signs, exchanges keys or proves identity (TLS, SSH, VPNs, certificates, tokens, secrets files, backups, signed updates)
---
# Cryptography

Post-quantum protection is a requirement from the first design, trials included, even when the
request doesn't mention it. Choose what fits the project, from what its tools support today, not
from memory.

- Confidentiality first: data copied today can be decrypted later, and re-encrypting it then
  doesn't protect the copies. Next, keys that stay trusted for years and are slow to replace.
- Cover the whole path: every hop, backup and login, and the keys that protect other keys. One
  classical link can undo the rest.
- Prefer standard hybrid schemes in maintained implementations; never design your own.
- Keep algorithms replaceable: formats and protocols you design say which one they use.
- Confirm what a real connection or file actually used. A silent fallback to classical is a
  failure wherever you control both ends.
- Where something can't be post-quantum, look for a way around it. Otherwise use the strongest
  option it supports, and tell the user what stays classical, what that exposes and what would
  unblock it.
- Classical cryptography outside the task: report it, don't migrate it unasked.
