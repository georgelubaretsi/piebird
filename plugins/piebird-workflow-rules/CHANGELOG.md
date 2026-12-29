# Changelog

All notable changes to this plugin are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/2.0.0/),
and this plugin adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- In omp, a `wait` written beside other calls no longer keeps their results from the agent: once
  they have finished and the `wait` has gone on for 20 seconds more, it ends, in subagents too. A
  `wait` written before other calls, which start only when it ends, ends after 20 seconds as well.
- In Claude Code, a mod (`com.anthropic.claudecode/`) puts the rules in a block of the
  conversation's context, at its start and after compaction or `/clear`: the always-applied ones
  for the main agent in full, the others by name and file, for the agent to read when one fits.
  The reviewer's rule stays out.
- For Codex, the skill.
- Supported hosts: omp, Claude Code, Codex.
- [What the model sees](../../docs/model/piebird-workflow-rules.md): every rule and the skill as
  the agents get them.
- Rule `piebird-workflow-rules` (in full, every agent), in three sections: think before building
  (before a non-trivial change, find what already defines or solves it, state what must be true,
  and decide how it fails); proportion (weigh each possible problem by how likely it is in real
  use, how much it would hurt and what handling it costs; leave what's unlikely and minor, and
  call work done when only such issues remain); recurring corrections (weigh a correction first,
  then fix the class of the mistake rather than the one example, and stop to redesign when
  corrections repeat).
- Rule `piebird-workflow-rules-main` (in full, main agent only), asking for decisions: don't ask
  what you can find out; explain and discuss in plain text and use the ask tool only for the
  final pick, each option saying what you get and what you give up; keep discussing in plain text
  when the user cancels the ask tool and writes instead; take a clear safe default and say so,
  continue agreed work without asking.
- Rule `piebird-workflow-rules-reviewer` (in full, the `reviewer` agent): report a finding only
  when acting on it is worth more than it costs. The README shows how to give Codex code review
  the same text.
- Rule `project-tooling`: use the project's own dev shell, scripts, lockfiles and CI steps; write
  AGENTS.md as a README for agents (fixed sections, short bullets, detail in `docs/`, 2–5 code
  review rules each with a safe path, the threat model in `docs/threat-model.md`).
- Rule `changelog`: every project keeps a CHANGELOG.md, and every change users would notice adds
  an entry in the same change. Where a tool writes the changelog (release-please,
  semantic-release, changesets, towncrier), the entry is that tool's input and its output is
  never edited. The format is the project's own, otherwise Keep a Changelog; a project that
  never releases closes its Unreleased section into a dated monthly section at the first change
  of a new month.
- Rule `commits-and-branches`: commit messages in Conventional Commits 1.0.0 and branch names
  starting with `feat/`, `fix/`, `hotfix/` or `chore/`, unless the project names them its own
  way. Names only: when and how to branch, merge and release stays the project's.
- Rule `interfaces`: each operation declared once, with its input and output as JSON Schema
  checked on every call and whether it is read-only, destructive, idempotent or open-world, its
  logic in a pure core; every operation reachable headless, with UI, CLI, RPC and MCP as thin
  adapters over it. CLIs follow clig.dev, take secrets on stdin and keep them in the system's
  credential store, and add a JSON contract (`--json`, `--input`, exit codes, errors, paging) and
  `--help --json`, which prints the operations as MCP tool definitions. A program with live
  state or long operations also runs as one process in two modes, `rpc` (JSON-RPC 2.0) for
  scripts and `mcp` for agents, with MCP's progress and cancellation in both. Programs that hold
  secrets or grant access keep third-party code in the process holding them to a pinned, reviewed
  minimum and run the rest, `rpc` and `mcp` included, as a separate executable without secrets;
  approvals come only from their own prompt, and secrets never travel in `rpc`/`mcp` params.
- Rule `cryptography`, listed for every agent: post-quantum by default. An agent reads it before it
  chooses or changes anything that encrypts, signs, exchanges keys or proves identity, also when the
  request doesn't mention it. It says what comes first (confidentiality, then keys trusted for
  years), to cover the whole path and check what was really used, and to tell the user what stays
  classical; which algorithms and tools fit is left to the agent.
- Rule `workspace-layout` (main agent, read when it applies): a workspace is an umbrella git repo
  with an allowlist `.gitignore` and a `workspace.repos` list (vcs2l); each repo's worktrees sit
  beside it as `<repo>-<slug>`, never inside a checkout; a repo too big to check out whole gets a
  sparse worktree; upstream sources are flake inputs linked at `reference/<name>`; data lives in
  DVC (one `.dvc` file per folder, a DVC remote, one shared cache); program state in
  `~/.local/state/<project>/`.
- Rules `nix-copies-folder` and `worktree-beside-repo`, watched in every agent: omp stops a tool
  call that hands Nix a folder (`path:`, `getFlake` of a plain path) or makes a worktree inside a
  checkout before it runs, and gives the agent the rule. They cost nothing until one fires.
- Skill `failure-classes`: ten general failure classes, each with its members and how to test them.
- README, with a demo video: omp fixes a reported bug and the other place with the same flaw,
  with tests.

### Changed

- Rule `piebird-workflow-rules`, a section on what later agents must know: keep it where it acts
  on its own, a check that fails when someone breaks it, and fix the code along with the check
  when the code breaks it today; `AGENTS.md` gets at most a line pointing to a docs page, and
  nothing when it already says it.
- Rule `project-tooling` no longer prescribes how to write an `AGENTS.md` (fixed sections, line
  counts, a `docs/` file per topic).
- Rule `piebird-workflow-rules`, recurring corrections: a review finding counts as a correction.
  Workarounds piling up around one tool, library or design also put the approach in question,
  besides an area corrected twice, a fix causing a new correction and two corrections sharing a
  cause. The agent then stops fixing that area and reports each correction with its evidence,
  the shared cause (our code, or the tool or design chosen), the options with what each gives
  and takes away (the smallest change, the way mature projects do it, a narrower scope) and what
  is uncertain; also when the user chose the approach. Until the user decides, the main agent
  keeps to the current approach and does the work that doesn't depend on the answer, where it
  used to wait; it says it once, and again only with new evidence.
- Rule `piebird-workflow-rules-main`, two new sections. Every message to the user stands alone:
  the whole current answer, whatever prompted it, with one line for what changed. Advice on an
  answer (an advisory, a review, a notice that judges it) is weighed, not obeyed: correct what
  is wrong, keep a useful unproven claim marked as an inference with what would settle it,
  delete only what is false or useless, and send nothing new when nothing changes; the user's
  instruction wins over advice. A notice stating a fact or an instruction from the harness is
  followed.
- The always-applied rules are named for whom they are: `proportion`, `think-before-building`
  and `recurring-corrections` are one rule, `piebird-workflow-rules` (same text, its sections
  pointing at each other); `ask-for-decisions` is `piebird-workflow-rules-main` and
  `proportion-review` `piebird-workflow-rules-reviewer`. A rule turned off by its old name in
  omp's `disabledRules` needs the new one.
- Renamed from `workflow` to `piebird-workflow-rules`, one name for the folder, `plugin.json`,
  `package.json` and the catalog: install it as `piebird-workflow-rules@piebird`.
