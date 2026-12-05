---
name: threads
description: "Threads, the folders that keep work in progress. Read this before you open, create or update a thread, and before switching topic or ending the session: where threads live, the two files of each, the few parts the plugin reads, and when to write them."
---

# Threads

A thread carries one line of work across sessions: what the user wants, where it stands, what comes next. Write it for whoever picks the work up next, often an agent with none of your context.

## A thread is a folder

- The threads folder is the one the open-threads list names ("Open threads in threads/", "No open threads in threads/"): write there, with no need to read any setting. The list reads it from the plugin's `folder` setting, in the project's `.agents/piebird/settings.json` as `{"piebird-threads": {"folder": "<path>"}}`, relative to the project, or from `.omp/threads.json` as `{"folder": "<path>"}`; most projects have only one of the two, so open them only to change the folder. If the list says no folder is named, ask the user where threads should live, and add the setting with the first thread.
- One folder per open thread, `<name>/`, directly in the threads folder, holding two files. Anything else in the threads folder is not a thread. Move the thread's folder to `done/` when the work is finished.
- `thread.md` stays thin: what the work is for, where it stands, where it lives, the open questions. A new thread starts with both files, its `journal.md` holding a first dated entry.
- `journal.md` holds the details: dated entries, appended at checkpoints and never rewritten: what landed, findings, pull requests, the session ids that did the work.

## What the plugin reads

The open-threads list reads these parts of `thread.md`; the rest of both files is free.

- Front matter with `next` and `area` (where the design lives, or `none`), one line each. Quote a value that contains `: `.
- `next` is one short phrase: the next milestone, or the decision the work waits on. One line, at most 100 characters, one sentence at most. It changes only when that milestone is reached or the direction changes, not for each step. The list refuses a longer `next`, saying why, in place of it: move the detail to `journal.md`.
- Questions waiting on the user are `- ` items under `## Open questions for you`.
- Status isn't written anywhere: the list works it out from the folders, those questions and git, afresh before each prompt, so it already answers which threads are open and which wait on the user. A thread's time is the last commit touching its folder; one with no commit for 10 days drops out of the list (it says how many) until it changes again.

## The rest is yours

Shape `thread.md` to fit the work. Usually worth keeping:

- The user's words where they set direction, approved or ruled something out, quoted with where they said them (session id, line) so they can be checked; `session_read` finds them.
- What is approved but not done, what was ruled out and why, what is running and how you know.
- Links to what the work produced, not copies. A decision that limits future work goes where the project records decisions.

Leave out what git or the code already says.

## When to write

- Only the main agent writes threads; subagents report to it.
- Write `thread.md` and `journal.md` at checkpoints, when the work's state changes in a way the next session needs, and before switching topic or ending the session. Never every few turns, and never in a turn that answers the user.
- Commit the update: the list's times come from git.
- A thread is notes, not proof: before telling the user where a thread's work stands, check it against git, CI and running agents.
