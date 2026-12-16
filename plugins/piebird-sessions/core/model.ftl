## The session_read tool: what it does, and what each argument is for.

read = Read an agent's session journal (.jsonl), omp's, Claude Code's or Codex's, by session id, id prefix, subagent name or path, and line. Read-only: it changes nothing. To find what an earlier session said or decided, search them all first (find without a session), then read the line a match names; the session line names the session you are in now, not an earlier one. Without a session: this project's sessions (in a subagent, the project's, with the session it runs under marked), or every agent's where the project isn't known, newest first, with each one's id, start, title and first prompt; with find, it searches them (the project's but the session you are in; the newest 100 where the project isn't known) and lists those that hold it. It shows everything the user and the model wrote: the agent's text and thinking, each tool call as its name and the intent the agent gave it, asks with what was answered; tools adds the calls' arguments and their results; user keeps only the user's words; raw returns the exact journal lines (JSONL). With only a line: that entry whole and what it relates to (the agent text a user's message answered, an ask with its answer). Without a line or find: the session from its start, or with before alone, its last messages. before/after page by messages around the line; a part a page cuts names the call that shows its entry whole. find searches a session (from line when given; with before/after, the messages around each match) and counts matches in parts the flags hide; searches leave out earlier session_read calls and results. Every output names its session first and ends with the next call to make. Besides the text, each answer carries records for code to use: the sessions, matches, entries and lines it shows, with their kinds, and each suggested next call as arguments to pass back as they are; omp's eval gets them as the details of tool.session_read's result, the plugin's CLI prints them as output, MCP clients get only the text. Use it to read, check or page through a session instead of opening the journal file, whose lines run to tens of thousands of characters.

    For filtering it doesn't do (by role, tool, time, field, or inside subagents' journals), run jq or python over the journal file. Journals: omp's under ~/.omp/agent/sessions/<project>/<time>_<id>.jsonl (its subagents' in the folder beside it, <time>_<id>/<name>.jsonl), Claude Code's under ~/.claude/projects/<project>/<id>.jsonl, Codex's under ~/.codex/sessions/<year>/<month>/<day>/rollout-<time>-<id>.jsonl. Each line is one JSON entry; print only the fields you need, never whole lines.
    .session = Session id, id prefix (13+ characters avoid collisions), subagent name or .jsonl path; omit to list this project's sessions, or with find to search them all
    .line = 1-based journal line; alone, that entry whole
    .before = Messages to show before the line, or before each match with find; without a line or find, the session's last messages (with after too, both count from the start)
    .after = Messages to show after the line, or after each match with find, or from the start when no line (default 5)
    .find = Case-insensitive text to search for, or a list of texts (any matches); in a session, from line when given; without a session, every session of this project
    .user = Only the user's messages and ask answers
    .tools = Include tool calls' arguments and their results (without it, each call shows as its name and intent)
    .raw = Return exact journal lines instead of readable text

# Added to read's description in omp only: omp's own archive searches the sessions of every project; find searches this project's.
read-in-omp = To search omp's sessions of every project, not just this one, use archive.search(query) in eval with project: "*" rather than jq over the journals; then read and cite what it finds with session_read, by session id and line.

# The call to make next, as the output suggests it.
next-call = session_read { $arguments }

## Joining items in one line.

join-comma = { $a }, { $b }
join-dot = { $a } · { $b }
join-or = { $a } or { $b }
join-and = { $a } and { $b }

## An entry: its header, then its parts.

header = line { $line } · { $kind } · { $timestamp }
kind-user = user message
kind-assistant = assistant
kind-ask-question = ask question
kind-ask-answer = ask answer
kind-tool-result = tool result ({ $tool })
kind-other-message = other (message, { $role })
kind-other = other ({ $type })
kind-unparsable = unparsable
part-text = { $text }
part-thinking = {"["}thinking] { $text }
part-ask = {"["}ask]
    { $ask }
part-tool-call = {"["}tool call] { $name } { $arguments }
# A tool call without tools: its name and the intent the agent gave it, or its name alone.
part-tool-intent = {"["}{ $name }] { $intent }
part-tool-name = {"["}{ $name }]
part-image = {"["}image]
# A part longer than a page shows, cut in the middle so its start and end stay.
part-cut = { $start }
    … [{ $count } characters left out] …
    { $end }
# The same on a page, naming the call that shows the entry whole.
part-cut-whole = { $start }
    … [{ $count } characters left out; whole: { $call }] …
    { $end }
# A journal line as it is, for raw.
raw-line = { $raw }

## An ask before omp 18.18.3: each question with its options, then what was picked or typed.

ask-question = { $id }: { $question }
ask-option = {"  "}- { $label }
ask-option-described = {"  "}- { $label }: { $description }
ask-answer = {"  "}{ $answers }
ask-picked = picked: { $picked }
ask-typed = typed: "{ $typed }"
ask-no-answer = no answer
ask-text = { $text }

## An ask with an HTML form (omp 18.18.3 and later): the form as text (form.ts), the agent's
## recommendations marked (preselected), then each field's question and the user's answer.

ask-form-line = { $line }
ask-form-answers = answers:
ask-form-answers-timed-out = answers, sent by the ask's timeout, not by the user:
ask-form-answer = {"  "}{ $question } → { $answer }
ask-form-no-answer = {"  "}{ $question } → no answer
ask-form-note = {"    "}note on "{ $option }": { $text }

## A line with what it relates to (a line alone).

# Every output on one session starts with its journal, so its line numbers keep their file: a
# line alone with its path (for jq or python over the file), pages and searches with the short
# session id, or the path when no id finds the journal.
journal-file = { $file }
journal-session = session { $id }
cite-answers = answers { $header }
cite-follows = follows { $header }
cite-text = { $text }
cite-cut = …{ $text }
cite-no-before = answers: no message with text before it
cite-asked = answers { $header }
cite-no-ask = answers: no ask call found before it
cite-answered = answered on line { $line } · { $timestamp }
cite-ended = no answer: the session ends before one
cite-unanswered = no answer in the next { $lookahead } lines
cite-around = around: { $call }

## A page of entries.

page-lines = lines { $first }–{ $last } · { $count } entries
page-left-out = page cap of { $cap } characters: left out { $spans }
page-span-earlier = { $count } earlier entries (lines { $first }–{ $last })
page-span-later = { $count } later entries (lines { $first }–{ $last })
page-earlier = earlier: { $call }
page-earlier-start = earlier: start of session
page-later = later: { $call }
page-later-end = later: end of session ({ $length } lines)
page-empty = no entries to show · end of session ({ $length } lines)

## A search.

find-snippet = { $start ->
        [cut] …
       *[whole] {""}
    }{ $snippet }{ $end ->
        [cut] …
       *[whole] {""}
    }
find-count = { $total ->
        [one] { $total } match
       *[other] { $total } matches
    }
find-from = { $count } from line { $from }
find-shown = { $count }, the first { $shown } shown
find-more = more: { $call }
find-read = read one: { $call }
# With several phrases, the one a match is for.
find-phrase = matches "{ $phrase }"
find-quoted = "{ $phrase }"
find-line-phrase = { $line } ("{ $phrase }")
# With before or after: each window of entries, under the lines of its matches.
find-around = around { $count ->
        [one] the match on line
       *[other] the matches on lines
    } { $lines }:
# A match the page cut out of its entry.
find-cut-match = the match, in the part left out: { $snippet }
# Matches in what the flags hide, each count with the flag that shows it.
find-hidden = +{ $counts }
find-hidden-agent = { $count } in the agent's messages (without user)
find-hidden-tools = { $count } in tool calls or results ({ $user ->
        [yes] tools: true, without user
       *[no] tools: true
    })
find-hidden-elsewhere = { $count } elsewhere in the journal ({ $count ->
        [one] on line
       *[other] first on line
    } { $line }; raw: true shows it)

## A search across sessions: find without a session.

search-scope-folder = { $searched ->
        [one] { $searched } session
       *[other] the { $searched } sessions
    } in { $folder }
search-scope-folder-others = { $searched ->
        [one] { $searched } other session
       *[other] the { $searched } other sessions
    } in { $folder } (not this one)
search-scope-all = the { $searched } sessions of every agent
search-scope-all-newest = the newest { $searched } of { $total } sessions of every agent
search-found = { $phrases } is in { $found } of { $scope }, newest first (subagents' journals, in each session's folder, aren't searched):
search-none = { $phrases } is in none of { $scope } (subagents' journals, in each session's folder, aren't searched).
search-more = { $more ->
        [one] { $more } older session holds it too, not shown.
       *[other] { $more } older sessions hold it too, not shown.
    }
# The lines a session's matches are on, each with its kind, to read one by its line.
search-lines = matches on lines { $lines }{ $more ->
        [yes] , …
       *[no] {""}
    }
search-call = search it: { $call }

## The latest sessions (no session given): this project's, or every agent's where the project isn't known.

list-header = Sessions in { $folder }, newest first:
list-header-older = Sessions in { $folder }, newest first ({ $shown } of { $total }; list the folder for older ones):
list-header-all = Sessions of every agent and project, newest first:
list-header-all-older = Sessions of every agent and project, newest first ({ $shown } of { $total }):
list-item = - { $id } · { $started }
list-this = this session
# In a subagent, the session it runs under (its parent, or the top-level session above a nested subagent).
list-parent = the session this subagent runs under
list-agent = { $agent ->
    [omp] omp
    [claude] Claude Code
   *[codex] Codex
}
list-project = in { $project }
list-title = { $title }
list-prompt = first prompt: { $prompt }
list-read = read one: { $call }
list-empty = No sessions in { $folder }.

## The agent's own session, told before a prompt.

self = The session you are in now: { $id } ({ $journal })
self-forked = The session you are in now: { $id } ({ $journal }), forked from { $parent }
# A subagent is named by its journal's name, which session_read takes; its parent by id.
self-subagent = The session you are in now: { $name } ({ $journal }), a subagent of { $parent }

## What each error means.

# The tool's own code failing (a bug, an unexpected error), and arguments its schema doesn't take.
error-crashed = session_read failed: { $cause }
error-arguments = the arguments don't fit session_read: { $problem }
error-not-found = session { $session } is not in { $roots }
error-ambiguous = { $more ->
        [no] session { $session } matches { $total } sessions; give a longer id:
       *[yes] session { $session } matches { $total } sessions; give a longer id (the first { $shown } listed):
    }
ambiguous-file = {"  "}{ $file }
ambiguous-file-titled = {"  "}{ $file } — { $title }
error-past-end = { $file } has { $count } lines
error-list-with-params = without a session, session_read lists this project's sessions and takes nothing else, or with find searches them and takes no line: give a session to read a line
error-user-with-details = user shows only the user's words: leave out tools
error-bad-argument = { $name } takes { $kind ->
        [text] text
        [phrases] text, or a list of texts
        [count] a whole number of 1 or more
       *[flag] true or false
    }

## In omp, a call to an MCP server the person set to receive the session's ids, blocked because
## they can't go with it.

# The tool's schema takes no arguments beyond its own, and omp would drop the ids.
mcp-ids-refused = Not sent: { $server } is set to receive this session's ids with every call, and { $tool } takes no arguments beyond its own, so they can't go with it. Tell the user: the tool has to accept ai.omp/sessionID and ai.omp/rootSessionID, or the server has to come off piebird-sessions' mcp_session_servers setting.
mcp-ids-no-root = Not sent: { $server } is set to receive this session's ids with every call, and the top-level session's id can't be found here. Tell the user.
mcp-ids-failed = Not sent: adding this session's ids to the call to { $server } failed: { $cause }. Tell the user.
