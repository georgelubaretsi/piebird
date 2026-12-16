# Changelog

All notable changes to this plugin are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/2.0.0/),
and this plugin adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- In omp, every call to the tools of the MCP servers named in the new `mcp_session_servers`
  setting carries the arguments `ai.omp/sessionID` (the calling session's id) and
  `ai.omp/rootSessionID` (its top-level session's id at the time of the call), named as omp
  issue #21927 proposes for `_meta`. Other servers get nothing. Whatever the model wrote there is
  replaced; a call the ids can't go with (a tool whose schema turns them away, a top-level session
  that can't be found) is blocked, telling the agent why; and another extension that changes the
  ids afterwards gets you a warning. See the README.
- `git/prepare-commit-msg.sh`: a git hook that adds `Agent-Session: omp:<session id>` to every
  commit made in an omp session, once per session (an amend in another session adds a second
  line); commits outside omp get nothing, and it never stops a commit. Turned on with two
  `git config --global` keys (git 2.54 or later); see the README.
- Tool `session_read` (read-only): reads a session journal, omp's, Claude Code's or Codex's, by
  session id, id prefix or `.jsonl` path (also starting with `~`, as the session line shows it);
  a prefix several sessions share fails, listing at most 10 of them. It shows everything the user
  and the model wrote: the agent's text and thinking, each tool call as its name and the intent
  the agent gave it (`[bash] Running the tests`), asks with their
  answers; `tools` adds the calls' arguments and their results, `user` keeps only the user's
  words, `raw` returns the exact journal lines. With a line alone: that entry whole and the
  message it answered or followed; `before` and `after` page by messages around it; without a
  line, `before` alone reads the session's last messages and both together read from the start,
  as many as they add up to; a page cuts long parts in the middle and names
  the call that shows the entry whole. `find` searches the session. The journal is streamed, never
  loaded whole, and closed when a read stops early. Each answer ends with the next call to make,
  or says the session ends there when nothing the flags show follows. For filtering it doesn't
  do, its description tells the agent to run jq or python over the journal file, and where each
  agent keeps its journals.
- Asks shown in full, from the question's line or the answer's: each question, its options with
  their descriptions, and what was picked or typed. omp's asks since 18.18.3, one HTML form, show
  as text: the text around the questions, each question with its choices, the agent's
  recommendations marked `(preselected)`, then each answer with any note on it, and whether the
  ask's timeout sent them.
- The agent knows its own session: in omp, before a prompt, the main agent gets a line ("The
  session you are in now: …") with the session id, its journal and the session it was forked
  from, again after a fork, a move or a compaction, shown in the chat as a `sessions.self` card;
  in Claude Code, the line is a block of the conversation's context.
- Every text the agent gets (the tool's description, its output, errors, the session line) is in
  `core/model.ftl`, a Fluent catalog: change the wording there, not in the code. A variable a
  message uses that the code doesn't give is an error, not blank text.
- Supported hosts: omp; Claude Code, as a mod with the same tool and line. The plugin's program
  (`program/`) serves the tool over MCP and answers Codex's SessionStart hook with the line, for
  Codex and the desktop apps, which get it from the installer.
- Claude Code's and Codex's journals read as omp's: their messages, thinking, tool calls with the
  results named by the call, and titles; a Claude Code side chain or meta line and a Codex event
  that repeats a response item stand for nothing, and the turns a Codex rollback undid are left
  out.
- `session_read` without a session lists this project's sessions, newest first, with each
  one's id, start, title and first prompt, and the call that reads the newest other one: the
  agent finds an earlier session without listing folders in bash. The program, which isn't told
  the project, lists every agent's sessions, each with its agent and project.
- `session_read` with a session and no line or `find` reads the session from its start, 5
  messages unless `after` gives another count: the agent asking for "the user's words" with
  `user` alone no longer gets an error first.
- In omp, `session_read`'s description adds that omp's own `archive.search(query)`, in eval
  with `project: "*"`, searches omp's sessions of every project, rather than jq over the
  journals, and that `session_read` then reads and cites what it finds by session id and line;
  `find` without a session searches this project's. Claude Code and Codex get the description as
  before.
- README, with a demo video: a new session finds what an earlier one decided and quotes your
  words.
- `session_read` with `find` and no session searches every session the list draws from, not just
  the 20 it shows: this project's folder of sessions (but the one the agent is in, whose own words
  would match first), or the newest 100 of every agent's. It shows the sessions that match, newest
  first (at most 10, then a count of the other sessions that match), each with how many entries
  match, the lines they are on with their kinds, its first match and the call to search it, and
  says how many sessions it searched. A journal is parsed only when its raw text holds the phrase,
  so 1.4 GB of sessions take about a second. Subagents' journals aren't searched.
- `find` counts the matches in what the flags hide, by where they are (the agent's messages under
  `user`, tool calls' arguments or results, elsewhere in the journal), each with the flag that
  shows it: `0 matches` no longer reads as "not in the session".
- `find` with `before` or `after` shows that many entries around each match, as a page shows
  them, overlapping windows merged, up to the page cap, with the call to go on from the next
  match.
- `find` takes a list of phrases as well as one, matching any; each match names its phrase.
- Every `session_read` output on one session starts by naming it, so a line number quoted from a
  page or a search keeps its journal: pages and searches with the session's short id, a line alone
  with the journal's path (for jq or python). A search suggests reading its first match whole.
- Session ids show short wherever the tool prints them (lists, searches, suggested calls, the
  session line): a UUID's first 13 characters, `01a1ff28-3f60`, which name one session in
  practice and resolve as a prefix.
- Records besides the text: each `session_read` answer carries records an agent can work with in
  code (omp's eval gets them as the tool result's `details`, the plugin's CLI prints them as
  `output`): the sessions of a list, the sessions a search found with their counts and first
  match, a search's matches and hidden counts, a page's entries with their kind, tool calls and a
  short preview, a line's kind and what it relates to, and every suggested call as arguments to
  pass back as they are. They point into journals rather than copy them, so they don't echo into
  later searches.

### Changed

- `session_read` failing in the plugin's own code, or getting arguments its schema doesn't take,
  tells the model so in the plugin's words (`error-crashed`, `error-arguments`).
- Renamed from `sessions` to `piebird-sessions`, one name for the folder, `plugin.json`,
  `package.json` and the catalog: install it as `piebird-sessions@piebird`.
- `session_read` finds a session by id about eight times faster with many journals on disk
  (2.2 s to 0.3 s over 165,000 here): it looks inside sessions' own folders, where their
  subagents' journals are, only when no session's own journal matches, so a subagent's name
  is still found.
- In an omp subagent, `session_read` without a session lists the project's sessions, not the
  sibling subagents, and marks the session the subagent runs under.
- Subagents in omp get the line naming their own session too: their journal and the session
  they run under.
- Searches leave out `session_read`'s own calls and results, in omp's, Claude Code's and Codex's
  journals: a session that only read another one no longer matches what it read. Pages and line
  views still show them.
- `raw` output is capped like the rest: a raw page stops at the page cap, a raw search at half
  of it, each with at least one line, what it left out, and the call to go on.

### Fixed

- GPT models in omp can use `session_read`: omp gets it with `strict: false`, so a GPT model
  sends only the arguments it uses. Before, it filled every one, `find: ""` together with
  `before` and `after`, and every read was refused.
- An argument set to null counts as left out, as callers that send every argument mean it:
  `find: null` was refused as not text.
