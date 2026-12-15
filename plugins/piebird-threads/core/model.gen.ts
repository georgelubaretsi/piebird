// Generated from model.ftl by `bun run build`; edit model.ftl.
import { Catalog } from "../kit/core/model";

const SOURCE =
	'## The card put in front of the main agent: at the session\'s start and after each compaction.\n\ncard = Threads in { $folder }/ keep work in progress across sessions: { $open } open, { $waiting } waiting on the user{ $dormant ->\n        [0] {""}\n       *[other] , { $dormant } dormant\n    }{ $unreadable ->\n        [0] {""}\n       *[other] , { $unreadable } unreadable (`threads_list` says why)\n    }{ $latest ->\n        [none] {""}\n       *[other] , the latest changed { $latest }\n    }. When the user asks what is going on or what needs them, start with `threads_list`. Before you start work, check whether a thread already covers it (`threads_list` with `search`) and continue that thread rather than open a second one; `threads_show` reads one.\nnone = No open threads in { $folder }/{ $dormant ->\n        [0] .\n       *[other] {" "}({ $dormant } dormant: `threads_list` with `search` finds them).\n    }\nno-folder = No threads folder here: neither the plugin\'s folder setting nor a .omp/threads.json names one, so what you were told about threads earlier no longer applies.\n\n## A time as the agent reads it: calendar days in the computer\'s time zone.\n\nage-today = today\nage-yesterday = yesterday\nage-days = { $count } days ago\nage-last-week = last week\nage-weeks = { $count } weeks ago\nage-last-month = last month\nage-months = { $count } months ago\n\n## The threads_list tool: what it does, and what each argument is for.\n\nlist = List the project\'s threads, the folders that keep work in progress across sessions: each one\'s name, how many questions wait on the user, when it last changed, its next step and where its design lives; threads waiting on the user first, then the newest. Without search: open threads only, with the count of dormant ones (no commit for 10 days). With search: dormant threads match too, marked dormant.\n    .search = Case-insensitive words; a thread matches when every word appears in its name, its next step or its thread.md\n    .waiting = Only threads with questions waiting on the user\n\nlist-header = { $searched ->\n        [yes] Threads in { $folder }/ matching "{ $search }"\n       *[no] Open threads in { $folder }/\n    }{ $waiting ->\n        [yes] {" "}waiting on the user\n       *[no] {""}\n    } ({ $count }{ $dormant ->\n        [0] {""}\n       *[other] ; { $dormant } dormant not shown, `search` finds them\n    }){ $listed ->\n        [yes] :\n       *[no] .\n    }\nthread = - { $name }\nwith-detail = { $line } \u00b7 { $detail }\nthread-waiting = { $questions ->\n        [one] { $questions } question for the user\n       *[other] { $questions } questions for the user\n    }\nthread-age = { $age }{ $uncommitted ->\n        [yes] {" "}(uncommitted)\n       *[no] {""}\n    }\nthread-dormant = dormant\nthread-next = next: { $next }\nthread-next-refused = next refused: { $reason }; keep it to one phrase of at most 100 characters, the next milestone or what the work waits on, and move the detail to { $name }/journal.md\nthread-area = { $area }\nthread-unreadable = - unreadable: { $source }: { $reason }\n\n## The threads_show tool.\n\nshow = Read one thread: its thread.md whole, then the end of its journal.md (about the last 4,000 characters, from the start of an entry), saying how much comes before it; then, for each entry shown, the session(s) and short hash of the commit that added it.\n    .name = The thread\'s folder name, as threads_list gives it\n\nshow-thread = { $path }, changed { $age }{ $uncommitted ->\n        [yes] {" "}(uncommitted)\n       *[no] {""}\n    }:\nfile-text = { $text }\nshow-thread-undated = { $path }:\nshow-journal = { $earlier ->\n        [0] { $path }, whole:\n       *[other] { $path }, its end ({ $earlier } earlier characters left out; read the file for them):\n    }\nshow-no-journal = No { $path }.\nshow-entries = Sessions of the journal\'s entries, from the commits that added them:\nshow-entry = - { $heading } \u00b7 { $sessions } \u00b7 { $commit }\nshow-entry-commit = - { $heading } \u00b7 { $commit }\nshow-entry-uncommitted = - { $heading } \u00b7 not committed yet\nshow-entries-unknown = No sessions for the journal\'s entries: { $reason }\n\n## Why a thread\'s "next" was refused.\n\nnext-too-long = it is { $length } characters\nnext-line-break = it holds a line break\nnext-sentences = it holds more than one sentence\n\n## Why a thread file could not be listed, or the project\'s .omp/threads.json read.\n\nreason-no-front-matter = no front matter\nreason-no-field = no "{ $name }" in front matter\nreason-no-commit = no commit\nreason-git-exited = git exited { $status }\nreason-no-folder = { $config } names no "folder" (the threads folder, relative to the folder holding .omp/)\nreason-other = { $cause }\n\n## What each error means.\n\nerror-crashed = The threads tool failed: { $cause }\nerror-arguments = The arguments don\'t fit the threads tool: { $problem }\nerror-no-folder = No threads folder here: neither the plugin\'s folder setting nor a .omp/threads.json names one.\nerror-unknown-thread = No thread "{ $name }" in { $folder }/ (no { $name }/thread.md there); `threads_list` with `search` finds threads by their words.\n\n## A rule the plugin ships, given to an agent that has no rules of its own: its body.\n\nrule = { $body }\n';

export type Messages = {
	"age-days": {
		count: string | number;
	};
	"age-last-month": undefined;
	"age-last-week": undefined;
	"age-months": {
		count: string | number;
	};
	"age-today": undefined;
	"age-weeks": {
		count: string | number;
	};
	"age-yesterday": undefined;
	card: {
		dormant: string | number;
		folder: string | number;
		latest: string | number;
		open: string | number;
		unreadable: string | number;
		waiting: string | number;
	};
	"error-arguments": {
		problem: string | number;
	};
	"error-crashed": {
		cause: string | number;
	};
	"error-no-folder": undefined;
	"error-unknown-thread": {
		folder: string | number;
		name: string | number;
	};
	"file-text": {
		text: string | number;
	};
	list: undefined;
	"list-header": {
		count: string | number;
		dormant: string | number;
		folder: string | number;
		listed: string | number;
		search: string | number;
		searched: string | number;
		waiting: string | number;
	};
	"list.search": undefined;
	"list.waiting": undefined;
	"next-line-break": undefined;
	"next-sentences": undefined;
	"next-too-long": {
		length: string | number;
	};
	"no-folder": undefined;
	none: {
		dormant: string | number;
		folder: string | number;
	};
	"reason-git-exited": {
		status: string | number;
	};
	"reason-no-commit": undefined;
	"reason-no-field": {
		name: string | number;
	};
	"reason-no-folder": {
		config: string | number;
	};
	"reason-no-front-matter": undefined;
	"reason-other": {
		cause: string | number;
	};
	rule: {
		body: string | number;
	};
	show: undefined;
	"show-entries": undefined;
	"show-entries-unknown": {
		reason: string | number;
	};
	"show-entry": {
		commit: string | number;
		heading: string | number;
		sessions: string | number;
	};
	"show-entry-commit": {
		commit: string | number;
		heading: string | number;
	};
	"show-entry-uncommitted": {
		heading: string | number;
	};
	"show-journal": {
		earlier: string | number;
		path: string | number;
	};
	"show-no-journal": {
		path: string | number;
	};
	"show-thread": {
		age: string | number;
		path: string | number;
		uncommitted: string | number;
	};
	"show-thread-undated": {
		path: string | number;
	};
	"show.name": undefined;
	thread: {
		name: string | number;
	};
	"thread-age": {
		age: string | number;
		uncommitted: string | number;
	};
	"thread-area": {
		area: string | number;
	};
	"thread-dormant": undefined;
	"thread-next": {
		next: string | number;
	};
	"thread-next-refused": {
		name: string | number;
		reason: string | number;
	};
	"thread-unreadable": {
		reason: string | number;
		source: string | number;
	};
	"thread-waiting": {
		questions: string | number;
	};
	"with-detail": {
		detail: string | number;
		line: string | number;
	};
};

export const model = new Catalog<Messages>(SOURCE);
