# Changelog

All notable changes to this plugin are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/2.0.0/),
and this plugin adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- `threads_show` names, after the journal's end, each shown entry's session(s) and short commit,
  from the commit that added the entry's first line and its `Agent-Session` trailers; an entry not
  committed yet says so. When git can't say (a journal outside git), one line says why. The
  `threads` skill no longer asks for session ids in the journal: commit journal updates instead.

- Tools `threads_list` and `threads_show`, in omp (found through tool search) and Claude Code.
  `threads_list` lists the open threads, waiting ones first: each one's questions for you, age,
  next step and area, with the count of dormant ones; `search` finds threads whose name, next
  step or `thread.md` hold every word, dormant ones too, and `waiting` keeps those with questions
  for you. `threads_show` gives one thread's `thread.md` whole and the end of its `journal.md`
  (about the last 4,000 characters, from an entry's start), saying how much comes before it.
- The open threads in front of the agent: before a prompt, when the list changed (and after a
  compaction), the main agent gets a list of the project's open threads: each one's slug, whether
  it waits on you and with how many questions, when it was last updated (uncommitted or by its
  last commit), its next step and where its design lives. omp shows it in the chat as a
  `threads.list` card. Threads untouched for 10 days are counted, not listed, unless they have
  uncommitted changes; when the last one closes, a "no open threads" line replaces the list, and
  when nothing names a folder any more, a "no threads folder" line does. Renamed
  (`git mv`) threads, file names with spaces and Windows line ends are read. Subagents get nothing.
- Setting "Threads folder" (`folder`, a path): where the project keeps its threads, in its
  `.agents/piebird/settings.json` (relative to the project), the person's
  `~/.agents/piebird/settings.json` (relative to the home folder) or an agent's own plugin
  settings. When it is empty, the project's `.omp/threads.json` (`{"folder": "<path>"}`,
  relative to the folder holding `.omp/`) names it. The folder may lie outside the project;
  nothing is guessed, and a project that names none gets no list. The list names the folder it
  read.
- In Claude Code, a mod (`com.anthropic.claudecode/`) puts the rule and the open threads in a
  block of the conversation's context, at its start and after compaction or `/clear`.
- For Codex, the skill, whose description says when to read it.
- Rule `piebird-threads` (always applied), one sentence: read the `threads` skill before opening,
  creating or updating a thread, and before switching topic or ending the session.
- Skill `threads`: the parts of a thread file the list reads (the folder the setting names,
  asking the user when there is none; one file per open thread, finished
  ones in `done/`; `next` and `area` in the front matter; questions under
  `## Open questions for you`), and guidance for the rest, which the agent shapes to the work:
  the user's words with where they said them, what is approved, ruled out or running, links
  rather than copies. Only the main agent writes threads, updating and committing them when their
  state changes, at the latest before switching topic or ending the session, and checks a
  thread's claims before reporting on it.
- Every word the agent reads is in `core/model.ftl`; [what the model sees](../../docs/model/piebird-threads.md)
  shows the list and the rule in omp and Claude Code.
- Supported hosts: omp, Claude Code, Codex.
- README, with a demo video: omp lists the open threads, records your answer in one, and the
  list follows.

### Changed

- The agent gets a short card instead of the whole list: how many threads are open, how many wait
  on you, how many are dormant or unreadable, when the latest changed, and when to call
  `threads_list` and `threads_show`. omp sends it at the first prompt and once after each
  compaction, never again because a thread changed; Claude Code's context block holds it in
  place of the list. omp shows it in the chat as a `threads` card.
- Times show as coarse ages by calendar day in your time zone (today, yesterday, 3 days ago, last
  week, 2 weeks ago, last month, 2 months ago) instead of a month-day clock time; the tools' data
  also gives each time as ISO 8601 with its offset.
- A thread is a folder, `<name>/` in the threads folder, holding `thread.md` (the front matter
  `next` and `area`, the open questions, where the work stands) and `journal.md` (dated entries,
  appended at checkpoints). The list reads only folders with a `thread.md`; files beside them,
  such as the old one-file threads, are no longer read: move each `<name>.md` to
  `<name>/thread.md`. A thread's time is the newest commit touching its folder, so a journal
  entry keeps it in the list.
- `next` stays short: one line of at most 100 characters holding one sentence or phrase, the next
  milestone or what the work waits on. The list shows a longer one as refused, saying why, and
  asks for the detail in the thread's `journal.md`.
- The skill describes the folder, its two files and when to write them: at checkpoints and
  before switching topic or ending the session, never every few turns or in a turn that answers
  the user. The rule says one folder per line of work.
- The rule `threads` is `piebird-threads`: an always-applied rule is named for its plugin. The
  skill's description says when to read it (before opening, creating or updating a thread, and
  before switching topic or ending the session), for an agent with no rules such as Codex.
- In omp, a project's `.omp/plugin-overrides.json` no longer overrides your own threads folder:
  it ranks with the project's settings file, below yours.
- The threads skill starts from the folder the open-threads list names, so the agent writes there
  without reading the settings first, and answers which threads are open from the list.
- Renamed from `threads` to `piebird-threads`, one name for the folder, `plugin.json`,
  `package.json` and the catalog: install it as `piebird-threads@piebird`.
