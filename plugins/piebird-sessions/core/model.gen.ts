// Generated from model.ftl by `bun run build`; edit model.ftl.
import { Catalog } from "../kit/core/model";

const SOURCE =
	"## The session_read tool: what it does, and what each argument is for.\n\nread = Read an agent's session journal (.jsonl), omp's, Claude Code's or Codex's, by session id, id prefix, subagent name or path, and line. Read-only: it changes nothing. To find what an earlier session said or decided, search them all first (find without a session), then read the line a match names; the session line names the session you are in now, not an earlier one. Without a session: this project's sessions (in a subagent, the project's, with the session it runs under marked), or every agent's where the project isn't known, newest first, with each one's id, start, title and first prompt; with find, it searches them (the project's but the session you are in; the newest 100 where the project isn't known) and lists those that hold it. It shows everything the user and the model wrote: the agent's text and thinking, each tool call as its name and the intent the agent gave it, asks with what was answered; tools adds the calls' arguments and their results; user keeps only the user's words; raw returns the exact journal lines (JSONL). With only a line: that entry whole and what it relates to (the agent text a user's message answered, an ask with its answer). Without a line or find: the session from its start, or with before alone, its last messages. before/after page by messages around the line; a part a page cuts names the call that shows its entry whole. find searches a session (from line when given; with before/after, the messages around each match) and counts matches in parts the flags hide; searches leave out earlier session_read calls and results. Every output names its session first and ends with the next call to make. Besides the text, each answer carries records for code to use: the sessions, matches, entries and lines it shows, with their kinds, and each suggested next call as arguments to pass back as they are; omp's eval gets them as the details of tool.session_read's result, the plugin's CLI prints them as output, MCP clients get only the text. Use it to read, check or page through a session instead of opening the journal file, whose lines run to tens of thousands of characters.\n\n    For filtering it doesn't do (by role, tool, time, field, or inside subagents' journals), run jq or python over the journal file. Journals: omp's under ~/.omp/agent/sessions/<project>/<time>_<id>.jsonl (its subagents' in the folder beside it, <time>_<id>/<name>.jsonl), Claude Code's under ~/.claude/projects/<project>/<id>.jsonl, Codex's under ~/.codex/sessions/<year>/<month>/<day>/rollout-<time>-<id>.jsonl. Each line is one JSON entry; print only the fields you need, never whole lines.\n    .session = Session id, id prefix (13+ characters avoid collisions), subagent name or .jsonl path; omit to list this project's sessions, or with find to search them all\n    .line = 1-based journal line; alone, that entry whole\n    .before = Messages to show before the line, or before each match with find; without a line or find, the session's last messages (with after too, both count from the start)\n    .after = Messages to show after the line, or after each match with find, or from the start when no line (default 5)\n    .find = Case-insensitive text to search for, or a list of texts (any matches); in a session, from line when given; without a session, every session of this project\n    .user = Only the user's messages and ask answers\n    .tools = Include tool calls' arguments and their results (without it, each call shows as its name and intent)\n    .raw = Return exact journal lines instead of readable text\n\n# Added to read's description in omp only: omp's own archive searches the sessions of every project; find searches this project's.\nread-in-omp = To search omp's sessions of every project, not just this one, use archive.search(query) in eval with project: \"*\" rather than jq over the journals; then read and cite what it finds with session_read, by session id and line.\n\n# The call to make next, as the output suggests it.\nnext-call = session_read { $arguments }\n\n## Joining items in one line.\n\njoin-comma = { $a }, { $b }\njoin-dot = { $a } \u00b7 { $b }\njoin-or = { $a } or { $b }\njoin-and = { $a } and { $b }\n\n## An entry: its header, then its parts.\n\nheader = line { $line } \u00b7 { $kind } \u00b7 { $timestamp }\nkind-user = user message\nkind-assistant = assistant\nkind-ask-question = ask question\nkind-ask-answer = ask answer\nkind-tool-result = tool result ({ $tool })\nkind-other-message = other (message, { $role })\nkind-other = other ({ $type })\nkind-unparsable = unparsable\npart-text = { $text }\npart-thinking = {\"[\"}thinking] { $text }\npart-ask = {\"[\"}ask]\n    { $ask }\npart-tool-call = {\"[\"}tool call] { $name } { $arguments }\n# A tool call without tools: its name and the intent the agent gave it, or its name alone.\npart-tool-intent = {\"[\"}{ $name }] { $intent }\npart-tool-name = {\"[\"}{ $name }]\npart-image = {\"[\"}image]\n# A part longer than a page shows, cut in the middle so its start and end stay.\npart-cut = { $start }\n    \u2026 [{ $count } characters left out] \u2026\n    { $end }\n# The same on a page, naming the call that shows the entry whole.\npart-cut-whole = { $start }\n    \u2026 [{ $count } characters left out; whole: { $call }] \u2026\n    { $end }\n# A journal line as it is, for raw.\nraw-line = { $raw }\n\n## An ask before omp 18.18.3: each question with its options, then what was picked or typed.\n\nask-question = { $id }: { $question }\nask-option = {\"  \"}- { $label }\nask-option-described = {\"  \"}- { $label }: { $description }\nask-answer = {\"  \"}{ $answers }\nask-picked = picked: { $picked }\nask-typed = typed: \"{ $typed }\"\nask-no-answer = no answer\nask-text = { $text }\n\n## An ask with an HTML form (omp 18.18.3 and later): the form as text (form.ts), the agent's\n## recommendations marked (preselected), then each field's question and the user's answer.\n\nask-form-line = { $line }\nask-form-answers = answers:\nask-form-answers-timed-out = answers, sent by the ask's timeout, not by the user:\nask-form-answer = {\"  \"}{ $question } \u2192 { $answer }\nask-form-no-answer = {\"  \"}{ $question } \u2192 no answer\nask-form-note = {\"    \"}note on \"{ $option }\": { $text }\n\n## A line with what it relates to (a line alone).\n\n# Every output on one session starts with its journal, so its line numbers keep their file: a\n# line alone with its path (for jq or python over the file), pages and searches with the short\n# session id, or the path when no id finds the journal.\njournal-file = { $file }\njournal-session = session { $id }\ncite-answers = answers { $header }\ncite-follows = follows { $header }\ncite-text = { $text }\ncite-cut = \u2026{ $text }\ncite-no-before = answers: no message with text before it\ncite-asked = answers { $header }\ncite-no-ask = answers: no ask call found before it\ncite-answered = answered on line { $line } \u00b7 { $timestamp }\ncite-ended = no answer: the session ends before one\ncite-unanswered = no answer in the next { $lookahead } lines\ncite-around = around: { $call }\n\n## A page of entries.\n\npage-lines = lines { $first }\u2013{ $last } \u00b7 { $count } entries\npage-left-out = page cap of { $cap } characters: left out { $spans }\npage-span-earlier = { $count } earlier entries (lines { $first }\u2013{ $last })\npage-span-later = { $count } later entries (lines { $first }\u2013{ $last })\npage-earlier = earlier: { $call }\npage-earlier-start = earlier: start of session\npage-later = later: { $call }\npage-later-end = later: end of session ({ $length } lines)\npage-empty = no entries to show \u00b7 end of session ({ $length } lines)\n\n## A search.\n\nfind-snippet = { $start ->\n        [cut] \u2026\n       *[whole] {\"\"}\n    }{ $snippet }{ $end ->\n        [cut] \u2026\n       *[whole] {\"\"}\n    }\nfind-count = { $total ->\n        [one] { $total } match\n       *[other] { $total } matches\n    }\nfind-from = { $count } from line { $from }\nfind-shown = { $count }, the first { $shown } shown\nfind-more = more: { $call }\nfind-read = read one: { $call }\n# With several phrases, the one a match is for.\nfind-phrase = matches \"{ $phrase }\"\nfind-quoted = \"{ $phrase }\"\nfind-line-phrase = { $line } (\"{ $phrase }\")\n# With before or after: each window of entries, under the lines of its matches.\nfind-around = around { $count ->\n        [one] the match on line\n       *[other] the matches on lines\n    } { $lines }:\n# A match the page cut out of its entry.\nfind-cut-match = the match, in the part left out: { $snippet }\n# Matches in what the flags hide, each count with the flag that shows it.\nfind-hidden = +{ $counts }\nfind-hidden-agent = { $count } in the agent's messages (without user)\nfind-hidden-tools = { $count } in tool calls or results ({ $user ->\n        [yes] tools: true, without user\n       *[no] tools: true\n    })\nfind-hidden-elsewhere = { $count } elsewhere in the journal ({ $count ->\n        [one] on line\n       *[other] first on line\n    } { $line }; raw: true shows it)\n\n## A search across sessions: find without a session.\n\nsearch-scope-folder = { $searched ->\n        [one] { $searched } session\n       *[other] the { $searched } sessions\n    } in { $folder }\nsearch-scope-folder-others = { $searched ->\n        [one] { $searched } other session\n       *[other] the { $searched } other sessions\n    } in { $folder } (not this one)\nsearch-scope-all = the { $searched } sessions of every agent\nsearch-scope-all-newest = the newest { $searched } of { $total } sessions of every agent\nsearch-found = { $phrases } is in { $found } of { $scope }, newest first (subagents' journals, in each session's folder, aren't searched):\nsearch-none = { $phrases } is in none of { $scope } (subagents' journals, in each session's folder, aren't searched).\nsearch-more = { $more ->\n        [one] { $more } older session holds it too, not shown.\n       *[other] { $more } older sessions hold it too, not shown.\n    }\n# The lines a session's matches are on, each with its kind, to read one by its line.\nsearch-lines = matches on lines { $lines }{ $more ->\n        [yes] , \u2026\n       *[no] {\"\"}\n    }\nsearch-call = search it: { $call }\n\n## The latest sessions (no session given): this project's, or every agent's where the project isn't known.\n\nlist-header = Sessions in { $folder }, newest first:\nlist-header-older = Sessions in { $folder }, newest first ({ $shown } of { $total }; list the folder for older ones):\nlist-header-all = Sessions of every agent and project, newest first:\nlist-header-all-older = Sessions of every agent and project, newest first ({ $shown } of { $total }):\nlist-item = - { $id } \u00b7 { $started }\nlist-this = this session\n# In a subagent, the session it runs under (its parent, or the top-level session above a nested subagent).\nlist-parent = the session this subagent runs under\nlist-agent = { $agent ->\n    [omp] omp\n    [claude] Claude Code\n   *[codex] Codex\n}\nlist-project = in { $project }\nlist-title = { $title }\nlist-prompt = first prompt: { $prompt }\nlist-read = read one: { $call }\nlist-empty = No sessions in { $folder }.\n\n## The agent's own session, told before a prompt.\n\nself = The session you are in now: { $id } ({ $journal })\nself-forked = The session you are in now: { $id } ({ $journal }), forked from { $parent }\n# A subagent is named by its journal's name, which session_read takes; its parent by id.\nself-subagent = The session you are in now: { $name } ({ $journal }), a subagent of { $parent }\n\n## What each error means.\n\n# The tool's own code failing (a bug, an unexpected error), and arguments its schema doesn't take.\nerror-crashed = session_read failed: { $cause }\nerror-arguments = the arguments don't fit session_read: { $problem }\nerror-not-found = session { $session } is not in { $roots }\nerror-ambiguous = { $more ->\n        [no] session { $session } matches { $total } sessions; give a longer id:\n       *[yes] session { $session } matches { $total } sessions; give a longer id (the first { $shown } listed):\n    }\nambiguous-file = {\"  \"}{ $file }\nambiguous-file-titled = {\"  \"}{ $file } \u2014 { $title }\nerror-past-end = { $file } has { $count } lines\nerror-list-with-params = without a session, session_read lists this project's sessions and takes nothing else, or with find searches them and takes no line: give a session to read a line\nerror-user-with-details = user shows only the user's words: leave out tools\nerror-bad-argument = { $name } takes { $kind ->\n        [text] text\n        [phrases] text, or a list of texts\n        [count] a whole number of 1 or more\n       *[flag] true or false\n    }\n\n## In omp, a call to an MCP server the person set to receive the session's ids, blocked because\n## they can't go with it.\n\n# The tool's schema takes no arguments beyond its own, and omp would drop the ids.\nmcp-ids-refused = Not sent: { $server } is set to receive this session's ids with every call, and { $tool } takes no arguments beyond its own, so they can't go with it. Tell the user: the tool has to accept ai.omp/sessionID and ai.omp/rootSessionID, or the server has to come off piebird-sessions' mcp_session_servers setting.\nmcp-ids-no-root = Not sent: { $server } is set to receive this session's ids with every call, and the top-level session's id can't be found here. Tell the user.\nmcp-ids-failed = Not sent: adding this session's ids to the call to { $server } failed: { $cause }. Tell the user.\n";

export type Messages = {
	"ambiguous-file": {
		file: string | number;
	};
	"ambiguous-file-titled": {
		file: string | number;
		title: string | number;
	};
	"ask-answer": {
		answers: string | number;
	};
	"ask-form-answer": {
		answer: string | number;
		question: string | number;
	};
	"ask-form-answers": undefined;
	"ask-form-answers-timed-out": undefined;
	"ask-form-line": {
		line: string | number;
	};
	"ask-form-no-answer": {
		question: string | number;
	};
	"ask-form-note": {
		option: string | number;
		text: string | number;
	};
	"ask-no-answer": undefined;
	"ask-option": {
		label: string | number;
	};
	"ask-option-described": {
		description: string | number;
		label: string | number;
	};
	"ask-picked": {
		picked: string | number;
	};
	"ask-question": {
		id: string | number;
		question: string | number;
	};
	"ask-text": {
		text: string | number;
	};
	"ask-typed": {
		typed: string | number;
	};
	"cite-answered": {
		line: string | number;
		timestamp: string | number;
	};
	"cite-answers": {
		header: string | number;
	};
	"cite-around": {
		call: string | number;
	};
	"cite-asked": {
		header: string | number;
	};
	"cite-cut": {
		text: string | number;
	};
	"cite-ended": undefined;
	"cite-follows": {
		header: string | number;
	};
	"cite-no-ask": undefined;
	"cite-no-before": undefined;
	"cite-text": {
		text: string | number;
	};
	"cite-unanswered": {
		lookahead: string | number;
	};
	"error-ambiguous": {
		more: string | number;
		session: string | number;
		shown: string | number;
		total: string | number;
	};
	"error-arguments": {
		problem: string | number;
	};
	"error-bad-argument": {
		kind: string | number;
		name: string | number;
	};
	"error-crashed": {
		cause: string | number;
	};
	"error-list-with-params": undefined;
	"error-not-found": {
		roots: string | number;
		session: string | number;
	};
	"error-past-end": {
		count: string | number;
		file: string | number;
	};
	"error-user-with-details": undefined;
	"find-around": {
		count: string | number;
		lines: string | number;
	};
	"find-count": {
		total: string | number;
	};
	"find-cut-match": {
		snippet: string | number;
	};
	"find-from": {
		count: string | number;
		from: string | number;
	};
	"find-hidden": {
		counts: string | number;
	};
	"find-hidden-agent": {
		count: string | number;
	};
	"find-hidden-elsewhere": {
		count: string | number;
		line: string | number;
	};
	"find-hidden-tools": {
		count: string | number;
		user: string | number;
	};
	"find-line-phrase": {
		line: string | number;
		phrase: string | number;
	};
	"find-more": {
		call: string | number;
	};
	"find-phrase": {
		phrase: string | number;
	};
	"find-quoted": {
		phrase: string | number;
	};
	"find-read": {
		call: string | number;
	};
	"find-shown": {
		count: string | number;
		shown: string | number;
	};
	"find-snippet": {
		end: string | number;
		snippet: string | number;
		start: string | number;
	};
	header: {
		kind: string | number;
		line: string | number;
		timestamp: string | number;
	};
	"join-and": {
		a: string | number;
		b: string | number;
	};
	"join-comma": {
		a: string | number;
		b: string | number;
	};
	"join-dot": {
		a: string | number;
		b: string | number;
	};
	"join-or": {
		a: string | number;
		b: string | number;
	};
	"journal-file": {
		file: string | number;
	};
	"journal-session": {
		id: string | number;
	};
	"kind-ask-answer": undefined;
	"kind-ask-question": undefined;
	"kind-assistant": undefined;
	"kind-other": {
		type: string | number;
	};
	"kind-other-message": {
		role: string | number;
	};
	"kind-tool-result": {
		tool: string | number;
	};
	"kind-unparsable": undefined;
	"kind-user": undefined;
	"list-agent": {
		agent: string | number;
	};
	"list-empty": {
		folder: string | number;
	};
	"list-header": {
		folder: string | number;
	};
	"list-header-all": undefined;
	"list-header-all-older": {
		shown: string | number;
		total: string | number;
	};
	"list-header-older": {
		folder: string | number;
		shown: string | number;
		total: string | number;
	};
	"list-item": {
		id: string | number;
		started: string | number;
	};
	"list-parent": undefined;
	"list-project": {
		project: string | number;
	};
	"list-prompt": {
		prompt: string | number;
	};
	"list-read": {
		call: string | number;
	};
	"list-this": undefined;
	"list-title": {
		title: string | number;
	};
	"mcp-ids-failed": {
		cause: string | number;
		server: string | number;
	};
	"mcp-ids-no-root": {
		server: string | number;
	};
	"mcp-ids-refused": {
		server: string | number;
		tool: string | number;
	};
	"next-call": {
		arguments: string | number;
	};
	"page-earlier": {
		call: string | number;
	};
	"page-earlier-start": undefined;
	"page-empty": {
		length: string | number;
	};
	"page-later": {
		call: string | number;
	};
	"page-later-end": {
		length: string | number;
	};
	"page-left-out": {
		cap: string | number;
		spans: string | number;
	};
	"page-lines": {
		count: string | number;
		first: string | number;
		last: string | number;
	};
	"page-span-earlier": {
		count: string | number;
		first: string | number;
		last: string | number;
	};
	"page-span-later": {
		count: string | number;
		first: string | number;
		last: string | number;
	};
	"part-ask": {
		ask: string | number;
	};
	"part-cut": {
		count: string | number;
		end: string | number;
		start: string | number;
	};
	"part-cut-whole": {
		call: string | number;
		count: string | number;
		end: string | number;
		start: string | number;
	};
	"part-image": undefined;
	"part-text": {
		text: string | number;
	};
	"part-thinking": {
		text: string | number;
	};
	"part-tool-call": {
		arguments: string | number;
		name: string | number;
	};
	"part-tool-intent": {
		intent: string | number;
		name: string | number;
	};
	"part-tool-name": {
		name: string | number;
	};
	"raw-line": {
		raw: string | number;
	};
	read: undefined;
	"read-in-omp": undefined;
	"read.after": undefined;
	"read.before": undefined;
	"read.find": undefined;
	"read.line": undefined;
	"read.raw": undefined;
	"read.session": undefined;
	"read.tools": undefined;
	"read.user": undefined;
	"search-call": {
		call: string | number;
	};
	"search-found": {
		found: string | number;
		phrases: string | number;
		scope: string | number;
	};
	"search-lines": {
		lines: string | number;
		more: string | number;
	};
	"search-more": {
		more: string | number;
	};
	"search-none": {
		phrases: string | number;
		scope: string | number;
	};
	"search-scope-all": {
		searched: string | number;
	};
	"search-scope-all-newest": {
		searched: string | number;
		total: string | number;
	};
	"search-scope-folder": {
		folder: string | number;
		searched: string | number;
	};
	"search-scope-folder-others": {
		folder: string | number;
		searched: string | number;
	};
	self: {
		id: string | number;
		journal: string | number;
	};
	"self-forked": {
		id: string | number;
		journal: string | number;
		parent: string | number;
	};
	"self-subagent": {
		journal: string | number;
		name: string | number;
		parent: string | number;
	};
};

export const model = new Catalog<Messages>(SOURCE);
