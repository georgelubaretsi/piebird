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

It reads; it never changes a journal. Journals of hundreds of megabytes are read as they stream,
never held whole.

[What the model sees](../../docs/model/piebird-sessions.md): the tool's description, its answers
and errors, and the session line, word for word, in each agent.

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
