# piebird-sessions

Let your agent read past sessions: omp's, Claude Code's and Codex's. What did we decide
yesterday, what exactly did I say, what did the agent answer: the `session_read` tool finds it in
the session's journal, by session id and line, without the agent opening a file whose lines run to
tens of thousands of characters.

[![omp, Claude Code and Codex each find what an earlier session decided](../../demos/piebird-sessions/demo.webp)](../../demos/piebird-sessions/demo.mp4)

## Install

omp:

    omp plugin marketplace add georgelubaretsi/piebird
    omp plugin install piebird-sessions@piebird

Claude Code:

    claude plugin marketplace add georgelubaretsi/piebird
    claude plugin install piebird-sessions@piebird

Codex, ChatGPT and Claude on a Mac or a Windows PC: the piebird installer
([Install](../../README.md#install)), which puts the plugin's program in place with it.

## What it adds

- `session_read`: this project's sessions, newest first, with each one's title and first prompt;
  everything you and the model wrote (its text and thinking, each tool call by name and intent, a question
  with its options and what you picked or typed), tool calls' arguments and results when asked;
  one entry whole and what it relates to; pages of messages around a line, or a session's last
  ones; a search in one session or across all of the project's, which also says what it found in
  parts it doesn't show; only your own words; or the raw lines. Each answer names the session,
  with short ids, and ends with the next call to make. It reads every agent's journals, whichever
  agent asks. In omp, its description points the agent at omp's own `archive.search` to search
  omp's sessions of every project.
- A line telling the agent its own session id and journal, so it can cite where you said
  something: in omp, in the chat before the agent's first turn and after a fork or compaction,
  and for a subagent with the session it runs under; in Claude Code, in the conversation's
  context.
- In omp, the session's ids on every call to the MCP servers you name
  ([below](#session-ids-for-mcp-servers-omp)).

It reads; it never changes a journal. Journals of hundreds of megabytes are read as they stream,
never held whole.

[What the model sees](../../docs/model/piebird-sessions.md): the tool's description, its answers
and errors, the session line, and what becomes of a call to an MCP server you named, word for
word, in each agent.

## Session ids for MCP servers (omp)

omp runs MCP servers in its daemon, one process for every session, so a server can't tell from a
call which session made it. Name the servers that need to know in the `mcp_session_servers`
setting, by omp's names for them, separated by commas (a plugin's server is `plugin:server`):

    {"piebird-sessions": {"mcp_session_servers": "lab:vm-pool"}}

in `~/.agents/piebird/settings.json`, or `omp plugin config piebird-sessions set
mcp_session_servers lab:vm-pool`. Every call omp makes to their tools then carries two more
arguments; other servers get nothing.

| Argument | Value |
| --- | --- |
| `ai.omp/sessionID` | The calling session's id: a subagent's own. |
| `ai.omp/rootSessionID` | The top-level session's id at the time of the call, for its subagents too; after `/new`, a fork or a resume, the new one. It is the `sessionId` omp's `agent://peers` shows for that omp, so an agent can find the session to message. |

The names and meanings are the ones omp issue
[#21927](https://github.com/can1357/oh-my-pi/issues/21927) proposes for a request's `_meta`; until
omp sends them there, they travel as arguments. On the server's side:

- Read `_meta` first, then `arguments`: once omp sends them in `_meta`, nothing changes.
- Accept the two arguments without declaring them in the schema the model reads, and take them out
  before anything that refuses unknown fields. omp drops arguments a tool's schema doesn't allow
  (`additionalProperties: false`), so the plugin blocks a call to such a tool instead, and tells
  the agent why.
- They say who calls, not who may. The plugin always replaces what the model writes there, but
  anything else that reaches the server can claim any id.

A call is blocked, the agent told why, whenever the ids can't go with it: the tool's schema turns
them away, the top-level session can't be found (a subagent with no journal of its own while one
omp runs several top-level sessions, as ACP does), or adding them fails. Two limits:

- omp runs a tool with the input the last extension to change it returned. Another extension that
  changes a call to one of these servers after this one replaces the ids; you get a warning when
  the tool starts, but the call goes on.
- The arguments stay in the conversation: the session's journal, the tool's card in the chat, and
  what the model reads in later turns.

## Agent-Session commit line

`git/prepare-commit-msg.sh` adds a line naming the session to every commit an agent makes in an
omp session, so you can trace a commit back to the session that wrote it with `session_read`:

    Agent-Session: omp:01a12345-6789-7abc-8def-0123456789ab

It is a git trailer, the form Claude Code (`Claude-Session:`), GitHub Copilot
(`Agent-Logs-Url:`), Amp (`Amp-Thread-ID:`) and Entire (`Entire-Checkpoint:`) use for the same
purpose; `<agent>:<id>` follows Entire's session anchors. omp gives every command it runs its
session id (`PI_SESSION_ID`), and the script adds the line only when that is set and looks like
a session id (letters, digits, `-`), with `git interpret-trailers --if-exists addIfDifferent`:
an amend in the same session adds nothing, one in another session adds a second line. Your own
commits, outside omp, get nothing. The script never stops a commit.

Turn it on (git 2.54 or later, which runs hooks named in its config alongside a repository's own
hooks or `core.hooksPath`), with the script's absolute path in your copy of the plugin:

    git config --global hook.piebird-agent-session.event prepare-commit-msg
    git config --global hook.piebird-agent-session.command /path/to/piebird-sessions/git/prepare-commit-msg.sh

Turn it off:

    git config --global --remove-section hook.piebird-agent-session

Only omp sessions are covered for now: Claude Code and Codex would need to give the commands they
run their session id the way omp does with `PI_SESSION_ID`.
