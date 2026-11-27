// What each read returns besides its text: records an agent composes with in code (omp's eval
// gets them as the tool result's `details`, the program's CLI prints them as `output`). They are
// pointers into journals (lines, kinds, calls, short previews), never whole texts: omp writes a
// tool result's details into the session's own journal, and whole texts would echo into later
// searches. Every key is present; one with nothing to name is null. A call is the arguments
// object the text prints after `session_read`, ready to pass back as it is.
import type { ModelText } from "../kit/core/model";

/** What an entry is, in words that stay the same whatever the catalog says. */
export type EntryKind = "user" | "assistant" | "tool-result" | "ask" | "ask-answer" | "title" | "other";

/** session_read's arguments for a next step. */
export type Call = Readonly<Record<string, unknown>>;

/** A tool call an entry makes, asks aside: its name and the intent the agent gave it. */
export interface ToolRecord {
	name: string;
	intent: string | null;
}

/** An entry a page shows. */
export interface EntryRecord {
	line: number;
	kind: EntryKind;
	timestamp: string | null;
	tools: ToolRecord[];
	/** The entry's first characters as shown. */
	preview: string;
}

/** A match a search shows. */
export interface MatchRecord {
	line: number;
	kind: EntryKind;
	timestamp: string | null;
	/** The match with some context; null where the output shows the entry or its raw line instead. */
	snippet: string | null;
	/** The phrase it matches, of those given. */
	phrase: string;
}

/** Matches in what the flags hide, by where they are. */
export interface HiddenRecord {
	/** In the agent's messages, which `user` hides. */
	agent: number;
	/** In tool calls' arguments or results, which `tools` shows. */
	tools: number;
	/** Elsewhere in a journal line, which only `raw` shows. */
	elsewhere: number;
}

/** A session in a list. */
export interface SessionRecord {
	/** As the list shows it: a UUID's first 13 characters, another id whole. */
	id: string;
	file: string;
	started: string | null;
	title: string | null;
	prompt: string | null;
	agent: "omp" | "claude" | "codex" | null;
	project: string | null;
	/** This session. */
	current: boolean;
	/** The session this subagent runs under. */
	parent: boolean;
}

export interface ListRecord {
	output: "list";
	sessions: SessionRecord[];
	/** Older sessions not listed. */
	older: number;
	read: Call | null;
}

/** A session a search across sessions found. */
export interface FoundRecord {
	id: string;
	file: string;
	started: string | null;
	title: string | null;
	total: number;
	hidden: HiddenRecord;
	/** The first match, or the first hidden one when none shows. */
	first: MatchRecord | null;
	/** The shown matches' lines and kinds, the first SEARCH_LINES of them, to read one by its line. */
	lines: { line: number; kind: EntryKind }[];
	call: Call;
}

export interface SearchRecord {
	output: "search";
	phrases: string[];
	/** Sessions searched. */
	searched: number;
	sessions: FoundRecord[];
	/** Older sessions that match too, not shown. */
	more: number;
}

/** A window of entries around matches, with before/after. */
export interface WindowRecord {
	lines: number[];
	matches: number[];
}

export interface FindRecord {
	output: "find";
	session: string;
	file: string;
	total: number;
	matches: MatchRecord[];
	hidden: HiddenRecord;
	/** The call that goes on past the matches shown. */
	next: Call | null;
	/** With before or after; null without. */
	windows: WindowRecord[] | null;
}

export interface PageRecord {
	output: "page";
	session: string;
	file: string;
	entries: EntryRecord[];
	first: number | null;
	last: number | null;
	earlier: Call | null;
	later: Call | null;
}

/** The entry a line relates to: what a user's message answers or follows, an ask's answer or question. */
export interface RelatedRecord {
	line: number;
	kind: EntryKind;
}

export interface LineRecord {
	output: "line";
	session: string;
	file: string;
	line: number;
	kind: EntryKind;
	timestamp: string | null;
	tools: ToolRecord[];
	related: RelatedRecord | null;
	around: Call;
}

export type ReadRecord = ListRecord | SearchRecord | FindRecord | PageRecord | LineRecord;

/** A read's text and its records. */
export interface Read<R extends ReadRecord = ReadRecord> {
	text: ModelText;
	data: R;
}

/** Characters of an entry a page's record keeps. */
export const PREVIEW = 200;
