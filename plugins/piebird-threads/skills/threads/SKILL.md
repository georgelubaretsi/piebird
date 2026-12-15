---
name: threads
description: "Threads, the folders that keep work in progress. Read this before you open, create or update a thread, and before switching topic or ending the session: where threads live, the two files of each, the few parts the plugin reads, and when to write them."
---

# Threads

A thread carries one line of work across sessions: what the user wants, where it stands, what comes next. Write it for whoever picks the work up next, often an agent with none of your context.

## A thread is a folder

- The threads folder is the one the threads card names ("Threads in threads/ keep work in progress…", "No open threads in threads/"), which the agent gets at the session's start and after a compaction: write there, with no need to read any setting. The plugin reads it from its `folder` setting, in the project's `.agents/piebird/settings.json` as `{"piebird-threads": {"folder": "<path>"}}`, relative to the project, or from `.omp/threads.json` as `{"folder": "<path>"}`; most projects have only one of the two, so open them only to change the folder. If the card says no folder is named, ask the user where threads should live, and add the setting with the first thread.
- One folder per open thread, `<name>/`, directly in the threads folder, holding two files. Anything else in the threads folder is not a thread. Move the thread's folder to `done/` when the work is finished.
- `thread.md` stays thin: what the work is for, where it stands, where it lives, the open questions. A new thread starts with both files, its `journal.md` holding a first dated entry.
- `journal.md` holds the details: dated entries, appended at checkpoints and never rewritten: what landed, findings, pull requests. Each entry's session comes from the commit that adds it (the `Agent-Session` line omp agents' commits carry when the hook is on; `threads_show` lists them), so commit journal updates rather than writing session ids in.

## What the plugin reads

The card and the `threads_list` and `threads_show` tools read these parts of `thread.md`; the rest of both files is free.

- Front matter with `next` and `area` (where the design lives, or `none`), one line each. Quote a value that contains `: `.
- `next` is one short phrase: the next milestone, or the decision the work waits on. One line, at most 100 characters, one sentence at most. It changes only when that milestone is reached or the direction changes, not for each step. `threads_list` refuses a longer `next`, saying why, in place of it: move the detail to `journal.md`.
- Questions waiting on the user are `- ` items under `## Open questions for you`.
- Status isn't written anywhere: the plugin works it out from the folders, those questions and git, afresh on each call. The card counts the open threads and those waiting on the user; `threads_list` lists them (with `search`, finds threads by their words, dormant ones too; with `waiting`, only those waiting on the user), and `threads_show` reads one thread with its journal's end and the session(s) of each entry shown. A thread's time is the last commit touching its folder, shown as an age ("yesterday", "last week"); one with no commit for 10 days is dormant: counted, and listed only when a search finds it, until it changes again.

## The rest is yours

Shape `thread.md` to fit the work. Usually worth keeping:

- The user's words where they set direction, approved or ruled something out, quoted with where they said them (session id, line) so they can be checked; `session_read` finds them.
- What is approved but not done, what was ruled out and why, what is running and how you know.
- Links to what the work produced, not copies. A decision that limits future work goes where the project records decisions.

Leave out what git or the code already says.

## When to write

- Only the main agent writes threads; subagents report to it.
- Write `thread.md` and `journal.md` at checkpoints, when the work's state changes in a way the next session needs, and before switching topic or ending the session. Never every few turns, and never in a turn that answers the user.
- Commit the update: the threads' times come from git.
- A thread is notes, not proof: before telling the user where a thread's work stands, check it against git, CI and running agents.
