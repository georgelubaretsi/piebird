## The card put in front of the main agent: at the session's start and after each compaction.

card = Threads in { $folder }/ keep work in progress across sessions: { $open } open, { $waiting } waiting on the user{ $dormant ->
        [0] {""}
       *[other] , { $dormant } dormant
    }{ $unreadable ->
        [0] {""}
       *[other] , { $unreadable } unreadable (`threads_list` says why)
    }{ $latest ->
        [none] {""}
       *[other] , the latest changed { $latest }
    }. When the user asks what is going on or what needs them, start with `threads_list`. Before you start work, check whether a thread already covers it (`threads_list` with `search`) and continue that thread rather than open a second one; `threads_show` reads one.
none = No open threads in { $folder }/{ $dormant ->
        [0] .
       *[other] {" "}({ $dormant } dormant: `threads_list` with `search` finds them).
    }
no-folder = No threads folder here: neither the plugin's folder setting nor a .omp/threads.json names one, so what you were told about threads earlier no longer applies.

## A time as the agent reads it: calendar days in the computer's time zone.

age-today = today
age-yesterday = yesterday
age-days = { $count } days ago
age-last-week = last week
age-weeks = { $count } weeks ago
age-last-month = last month
age-months = { $count } months ago

## The threads_list tool: what it does, and what each argument is for.

list = List the project's threads, the folders that keep work in progress across sessions: each one's name, how many questions wait on the user, when it last changed, its next step and where its design lives; threads waiting on the user first, then the newest. Without search: open threads only, with the count of dormant ones (no commit for 10 days). With search: dormant threads match too, marked dormant.
    .search = Case-insensitive words; a thread matches when every word appears in its name, its next step or its thread.md
    .waiting = Only threads with questions waiting on the user

list-header = { $searched ->
        [yes] Threads in { $folder }/ matching "{ $search }"
       *[no] Open threads in { $folder }/
    }{ $waiting ->
        [yes] {" "}waiting on the user
       *[no] {""}
    } ({ $count }{ $dormant ->
        [0] {""}
       *[other] ; { $dormant } dormant not shown, `search` finds them
    }){ $listed ->
        [yes] :
       *[no] .
    }
thread = - { $name }
with-detail = { $line } · { $detail }
thread-waiting = { $questions ->
        [one] { $questions } question for the user
       *[other] { $questions } questions for the user
    }
thread-age = { $age }{ $uncommitted ->
        [yes] {" "}(uncommitted)
       *[no] {""}
    }
thread-dormant = dormant
thread-next = next: { $next }
thread-next-refused = next refused: { $reason }; keep it to one phrase of at most 100 characters, the next milestone or what the work waits on, and move the detail to { $name }/journal.md
thread-area = { $area }
thread-unreadable = - unreadable: { $source }: { $reason }

## The threads_show tool.

show = Read one thread: its thread.md whole, then the end of its journal.md (about the last 4,000 characters, from the start of an entry), saying how much comes before it; then, for each entry shown, the session(s) and short hash of the commit that added it.
    .name = The thread's folder name, as threads_list gives it

show-thread = { $path }, changed { $age }{ $uncommitted ->
        [yes] {" "}(uncommitted)
       *[no] {""}
    }:
file-text = { $text }
show-thread-undated = { $path }:
show-journal = { $earlier ->
        [0] { $path }, whole:
       *[other] { $path }, its end ({ $earlier } earlier characters left out; read the file for them):
    }
show-no-journal = No { $path }.
show-entries = Sessions of the journal's entries, from the commits that added them:
show-entry = - { $heading } · { $sessions } · { $commit }
show-entry-commit = - { $heading } · { $commit }
show-entry-uncommitted = - { $heading } · not committed yet
show-entries-unknown = No sessions for the journal's entries: { $reason }

## Why a thread's "next" was refused.

next-too-long = it is { $length } characters
next-line-break = it holds a line break
next-sentences = it holds more than one sentence

## Why a thread file could not be listed, or the project's .omp/threads.json read.

reason-no-front-matter = no front matter
reason-no-field = no "{ $name }" in front matter
reason-no-commit = no commit
reason-git-exited = git exited { $status }
reason-no-folder = { $config } names no "folder" (the threads folder, relative to the folder holding .omp/)
reason-other = { $cause }

## What each error means.

error-crashed = The threads tool failed: { $cause }
error-arguments = The arguments don't fit the threads tool: { $problem }
error-no-folder = No threads folder here: neither the plugin's folder setting nor a .omp/threads.json names one.
error-unknown-thread = No thread "{ $name }" in { $folder }/ (no { $name }/thread.md there); `threads_list` with `search` finds threads by their words.

## A rule the plugin ships, given to an agent that has no rules of its own: its body.

rule = { $body }
