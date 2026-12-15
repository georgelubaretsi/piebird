// The threads_list and threads_show tools (operations.json): the project's threads on demand, in
// place of a list in front of the agent. Both read the folder afresh on each call.
import type { Io, Place } from "../kit/core/io";
import type { ModelText } from "../kit/core/model";
import type { Handlers, Outcome } from "../kit/core/operations";
import type { AgentChoice } from "../kit/core/settings";
import type { ThreadsFolder } from "./folder";
import type { Thread, Threads } from "./list";
import { joinText } from "../kit/core/model";
import { coarseAge } from "./age";
import { threadsFolder } from "./folder";
import { isThreadName, readThreads, threadTime } from "./list";
import { model } from "./model.gen";

/** About how much of a journal's end threads_show gives. */
export const JOURNAL_END = 4000;

/** Where the tools look, as the shell knows it at the call; `now` gives seconds since the epoch. */
export interface ToolsAt {
	readonly place: Place;
	readonly choice?: AgentChoice;
	readonly now: () => number;
}

const pad = (value: number): string => String(Math.abs(value)).padStart(2, "0");

/** A time as ISO 8601 in the computer's time zone, with its offset (`2026-10-11T11:12:00+02:00`). */
export function localIso(seconds: number): string {
	const date = new Date(seconds * 1000);
	const offset = -date.getTimezoneOffset();
	const zone = `${offset < 0 ? "-" : "+"}${pad(Math.trunc(offset / 60))}:${pad(offset % 60)}`;
	const day = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
	return `${day}T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}${zone}`;
}

function isFields(input: unknown): input is Readonly<Record<string, unknown>> {
	return typeof input === "object" && input !== null && !Array.isArray(input);
}

function fields(input: unknown): Readonly<Record<string, unknown>> {
	if (isFields(input)) return input;
	throw new Error("the arguments are not an object");
}

/** Whether every word appears in the thread's name, its next step or its thread.md. */
function matches(thread: Thread, words: readonly string[]): boolean {
	const text = `${thread.name}\n${thread.next}\n${thread.text}`.toLowerCase();
	return words.every(word => text.includes(word));
}

/** One thread's line: its questions, its age, dormant, its next step and its area. */
function threadLine(thread: Thread, now: number): ModelText {
	const details = [
		...(thread.questions > 0 ? [model.text("thread-waiting", { questions: thread.questions })] : []),
		model.text("thread-age", {
			age: coarseAge(thread.time, now).text,
			uncommitted: thread.uncommitted ? "yes" : "no",
		}),
		...(thread.dormant ? [model.text("thread-dormant")] : []),
		thread.refused === undefined
			? model.text("thread-next", { next: thread.next })
			: model.text("thread-next-refused", { reason: thread.refused.text, name: thread.name }),
		...(thread.area === "none" ? [] : [model.text("thread-area", { area: thread.area })]),
	];
	return details.reduce(
		(line, detail) => model.text("with-detail", { line: line.text, detail: detail.text }),
		model.text("thread", { name: thread.name }),
	);
}

/** The list's answer for threads read from `folder`, given the call's search and waiting filter. */
export function listOutcome(
	folder: ThreadsFolder,
	read: Threads,
	at: { readonly search?: string; readonly waiting?: boolean; readonly now: number },
): Outcome {
	const words = (at.search ?? "").toLowerCase().split(/\s+/).filter(Boolean);
	const searched = words.length > 0;
	const shown = read.threads.filter(
		t => (searched ? matches(t, words) : !t.dormant) && (at.waiting !== true || t.questions > 0),
	);
	const dormant = read.threads.filter(t => t.dormant).length;
	const header = model.text("list-header", {
		folder: folder.name,
		searched: searched ? "yes" : "no",
		search: at.search ?? "",
		waiting: at.waiting === true ? "yes" : "no",
		count: shown.length,
		dormant: searched ? 0 : dormant,
		listed: shown.length > 0 || read.unreadable.length > 0 ? "yes" : "no",
	});
	const text = joinText([
		header,
		...shown.map(t => threadLine(t, at.now)),
		...read.unreadable.map(u => model.text("thread-unreadable", { source: u.source, reason: u.reason })),
	]);
	const threads = shown.map(t => ({
		name: t.name,
		questions: t.questions,
		updated: localIso(t.time),
		age: coarseAge(t.time, at.now).text,
		uncommitted: t.uncommitted,
		dormant: t.dormant,
		next: t.refused === undefined ? t.next : null,
		refused: t.refused === undefined ? null : t.refused.text,
		area: t.area,
	}));
	return { ok: true, text, data: { folder: folder.name, threads, dormant, unreadable: read.unreadable } };
}

/**
 * Where the journal's end starts: about the last `JOURNAL_END` characters, from the first line in
 * them that starts a dated entry or a `#` heading, else from the first line start in them.
 */
export function journalCut(text: string): number {
	if (text.length <= JOURNAL_END) return 0;
	const from = text.length - JOURNAL_END;
	const entry = /^(?:#|\d{4}-\d\d-\d\d)/gm;
	entry.lastIndex = from;
	const found = entry.exec(text);
	if (found !== null) return found.index;
	// The line end before the first line start at or after `from`.
	const end = text.indexOf("\n", from - 1);
	return end < 0 || end + 1 >= text.length ? from : end + 1;
}

/** A journal entry in the window threads_show gives, with the commit that added its first line. */
export interface JournalEntry {
	/** The entry's first line, as written. */
	readonly heading: string;
	/** Its line number in journal.md, from 1. */
	readonly line: number;
	/** The full hash of the commit that added the line; null while it is not committed. */
	readonly commit: string | null;
	readonly short: string | null;
	/** That commit's `Agent-Session` trailer values. */
	readonly sessions: readonly string[];
}

// An entry starts at a heading below the title (`##` and deeper), a title-level heading that starts with a date, or a
// line that starts with a date; the journal's `# name` title is not an entry.
const ENTRY_START = /^(?:#{2,}|#\s*\d{4}-\d\d-\d\d|\d{4}-\d\d-\d\d)/;

/** The entries starting at or after character `cut` of `whole`: their first lines and line numbers. */
function entryStarts(whole: string, cut: number): { heading: string; line: number }[] {
	let line = 1;
	for (let at = whole.indexOf("\n"); at >= 0 && at < cut; at = whole.indexOf("\n", at + 1)) line++;
	return whole
		.slice(cut)
		.split("\n")
		.flatMap((text, index) =>
			ENTRY_START.test(text) ? [{ heading: text.replace(/\r$/, "").trim(), line: line + index }] : [],
		);
}

async function gitOut(io: Io, dir: string, args: readonly string[]): Promise<string> {
	const run = await io.run(["git", "-C", dir, ...args]);
	if (run.exitCode === 0) return run.stdout;
	const said = run.stderr.trim().split("\n")[0] ?? "";
	throw new Error(said === "" ? model.text("reason-git-exited", { status: run.exitCode }).text : said);
}

const UNCOMMITTED = /^0+$/;

/**
 * Each entry's commit (`git blame` of its first line) and that commit's `Agent-Session` trailers,
 * in at most three git calls. Throws when git can't say.
 */
async function journalEntries(io: Io, dir: string, starts: readonly { heading: string; line: number }[]) {
	if (starts.length === 0) return [];
	let commits: Map<number, string>;
	try {
		const ranges = starts.flatMap(s => ["-L", `${s.line},${s.line}`]);
		const blame = await gitOut(io, dir, ["blame", "--porcelain", ...ranges, "--", "journal.md"]);
		commits = new Map();
		for (const header of blame.matchAll(/^([0-9a-f]{40,64}) \d+ (\d+)/gm))
			commits.set(Number(header[2]), header[1] ?? "");
	} catch (error) {
		// A journal git doesn't track yet (or a repository without commits): nothing is committed.
		const tracked = await gitOut(io, dir, ["ls-files", "--", "journal.md"]);
		if (tracked.trim() !== "") throw error;
		commits = new Map();
	}
	const hashes = [...new Set([...commits.values()].filter(h => !UNCOMMITTED.test(h)))];
	const found = new Map<string, { short: string; sessions: string[] }>();
	if (hashes.length > 0) {
		const format = "%H%x00%h%x00%(trailers:key=Agent-Session,valueonly,separator=%x00)%x01";
		const log = await gitOut(io, dir, ["log", "--no-walk=unsorted", `--format=${format}`, ...hashes]);
		for (const record of log.split("\x01")) {
			const [hash, short, ...sessions] = record.replace(/^\n/, "").split("\0");
			if (hash === undefined || hash === "" || short === undefined) continue;
			found.set(hash, { short, sessions: sessions.map(s => s.trim()).filter(Boolean) });
		}
	}
	return starts.map((start): JournalEntry => {
		const hash = commits.get(start.line);
		const commit = hash === undefined || UNCOMMITTED.test(hash) ? undefined : found.get(hash);
		return {
			...start,
			commit: commit === undefined ? null : (hash ?? null),
			short: commit?.short ?? null,
			sessions: commit?.sessions ?? [],
		};
	});
}

/** The sessions section after the journal: one line per entry, or why there is none. */
function entriesText(entries: readonly JournalEntry[] | string): ModelText | undefined {
	if (typeof entries === "string") return model.text("show-entries-unknown", { reason: entries });
	if (entries.length === 0) return undefined;
	return joinText([
		model.text("show-entries"),
		...entries.map(entry =>
			entry.short === null
				? model.text("show-entry-uncommitted", { heading: entry.heading })
				: entry.sessions.length === 0
					? model.text("show-entry-commit", { heading: entry.heading, commit: entry.short })
					: model.text("show-entry", {
							heading: entry.heading,
							sessions: entry.sessions.join(", "),
							commit: entry.short,
						}),
		),
	]);
}

/**
 * The journal's end as threads_show gives it, with its entries' commits or why git can't say: its
 * data, and its paragraphs of text.
 */
async function journalOf(io: Io, path: string) {
	const whole = await io.readText(path);
	if (whole === undefined) return { data: null, text: [model.text("show-no-journal", { path })] };
	const cut = journalCut(whole);
	let listed: readonly JournalEntry[] = [];
	let unknown: string | null = null;
	try {
		listed = await journalEntries(io, path.slice(0, path.lastIndexOf("/")), entryStarts(whole, cut));
	} catch (error) {
		unknown = error instanceof Error ? error.message : String(error);
	}
	const entries = unknown === null ? listed.map(({ short: _, ...entry }) => entry) : null;
	const text = whole.slice(cut);
	const sessions = entriesText(unknown ?? listed);
	return {
		data: { path, text, earlier: cut, entries, unknown },
		text: [
			joinText([
				model.text("show-journal", { path, earlier: cut }),
				model.text("file-text", { text: text.trimEnd() }),
			]),
			...(sessions === undefined ? [] : [sessions]),
		],
	};
}

async function showOutcome(io: Io, folder: ThreadsFolder, name: string, now: number): Promise<Outcome> {
	const path = `${folder.path}/${name}/thread.md`;
	const thread = isThreadName(name) ? await io.readText(path) : undefined;
	if (thread === undefined)
		return {
			ok: false,
			error: "unknown-thread",
			text: model.text("error-unknown-thread", { name, folder: folder.name }),
		};
	const when = await threadTime(io, folder, name);
	const journal = await journalOf(io, `${folder.path}/${name}/journal.md`);
	const age = when === undefined ? null : coarseAge(when.time, now).text;
	const head =
		when === undefined
			? model.text("show-thread-undated", { path })
			: model.text("show-thread", { path, age: age ?? "", uncommitted: when.uncommitted ? "yes" : "no" });
	const text = joinText(
		[joinText([head, model.text("file-text", { text: thread.trimEnd() })]), ...journal.text],
		"paragraph",
	);
	const updated = when === undefined ? null : localIso(when.time);
	return { ok: true, text, data: { name, path, age, updated, thread, journal: journal.data } };
}

/** The tools' handlers, by operation id, for a session at `at`. */
export function threadsHandlers(io: Io, at: ToolsAt): Handlers {
	const folderOrError = async (): Promise<ThreadsFolder | Outcome> =>
		(await threadsFolder(io, at.place, at.choice)) ?? {
			ok: false,
			error: "no-folder",
			text: model.text("error-no-folder"),
		};
	return {
		async list(input) {
			const { search, waiting } = fields(input);
			if (search !== undefined && typeof search !== "string") throw new Error("search is not text");
			if (waiting !== undefined && typeof waiting !== "boolean") throw new Error("waiting is not true or false");
			const folder = await folderOrError();
			if ("ok" in folder) return folder;
			const now = at.now();
			return listOutcome(folder, await readThreads(io, folder, now), { search, waiting, now });
		},
		async show(input) {
			const { name } = fields(input);
			if (typeof name !== "string") throw new Error("name is not text");
			const folder = await folderOrError();
			if ("ok" in folder) return folder;
			return showOutcome(io, folder, name, at.now());
		},
	};
}
