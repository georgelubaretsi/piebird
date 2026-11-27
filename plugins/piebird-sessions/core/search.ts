// find without a session: a search across the sessions a list shows (list.ts: this project's
// folder of them, or every agent's, the newest only), newest first. Each journal's raw text is
// checked for a phrase first, so only journals that hold one are parsed; the sessions found show
// how many entries match, shown and hidden, the first match, and the call to search the session.
// Past the ones shown, a journal is read only until its first match, to count it. session_read's
// own calls and results don't match (own.ts). Subagents' journals, in each session's own folder,
// aren't searched.
import type { Io } from "../kit/core/io";
import { joinText, type ModelText } from "../kit/core/model";
import { scan, type Tally } from "./find";
import { Journal } from "./journal";
import { item, journalsOf, type ListSource, type Marks, type Journal as SessionFile } from "./list";
import { openerOf, shortId } from "./lookup";
import { matchHeader, matchRecord, snippet } from "./match";
import { model } from "./model.gen";
import { callOf, callText, phrasesOf, type ReadParams } from "./params";
import { Phrases } from "./phrases";
import type { FoundRecord, Read, SearchRecord } from "./records";
import { joinItems, shownPath } from "./text";

/** Sessions shown at most (about 600 characters each); the others that match are counted. */
export const SEARCH_LIMIT = 10;
/** Every agent's journals run to many gigabytes: only the newest this many are searched. */
export const ALL_LIMIT = 100;
/** Journals checked for a phrase at once. */
const PARALLEL = 4;
/** Matched lines a session's block names with their kinds, so one can be read by its line. */
export const SEARCH_LINES = 10;

interface Found {
	session: SessionFile;
	tally: Tally;
}

/** What a search looks for: the call's arguments and its phrases. */
interface Search {
	params: ReadParams;
	phrases: Phrases;
}

async function tallyOf(io: Io, session: SessionFile, search: Search, firstOnly: boolean): Promise<Tally> {
	const journal = new Journal(session.file, openerOf(io, session.file));
	try {
		return await scan(journal, search.params, search.phrases, { firstOnly });
	} finally {
		await journal.close();
	}
}

/**
 * The sessions that match, the first SEARCH_LIMIT of them tallied, and how many more match. A
 * journal whose raw text holds a phrase may still match nothing: the phrase spans two lines, or
 * is only in session_read's own calls.
 */
async function searchAll(
	io: Io,
	sessions: readonly SessionFile[],
	search: Search,
): Promise<{ found: Found[]; more: number }> {
	const found: Found[] = [];
	let more = 0;
	for (let start = 0; start < sessions.length; start += PARALLEL) {
		const batch = sessions.slice(start, start + PARALLEL);
		const holds = await Promise.all(batch.map(s => search.phrases.inFile(openerOf(io, s.file))));
		for (const [index, session] of batch.entries()) {
			if (!holds[index]) continue;
			const full = found.length < SEARCH_LIMIT;
			const tally = await tallyOf(io, session, search, !full);
			if (tally.total + tally.hidden.total === 0) continue;
			if (full) found.push({ session, tally });
			else more++;
		}
	}
	return { found, more };
}

/** What was searched: a folder's sessions (`others` when this one was left out), or every agent's. */
function scope(
	source: ListSource,
	home: string,
	counts: { searched: number; total: number; others: boolean },
): ModelText {
	const { searched, total } = counts;
	if (source.kind === "folder") {
		const folder = shownPath(source.folder, home);
		return model.text(counts.others ? "search-scope-folder-others" : "search-scope-folder", { searched, folder });
	}
	return searched < total
		? model.text("search-scope-all-newest", { searched, total })
		: model.text("search-scope-all", { searched });
}

/** One session found: its list line, its counts, its first match, and the call to search it. */
async function block(
	io: Io,
	{ session, tally }: Found,
	params: ReadParams,
	at: Marks & { phrases: Phrases; home: string },
): Promise<{ text: ModelText; record: FoundRecord }> {
	const hidden = tally.hidden.line();
	const counts = joinItems(
		[model.text("find-count", { total: tally.total }), ...(hidden ? [hidden] : [])],
		"join-dot",
	);
	const hit = tally.hits.at(0) ?? tally.hidden.first;
	const call = callOf(
		{ ...params, session: shortId(session.id) ?? session.id },
		{ find: params.find, before: params.before, after: params.after },
	);
	const listed = await item(io, session, at);
	const lines = tally.hits.slice(0, SEARCH_LINES).map(h => ({ line: h.entry.line, kind: h.entry.entryKind }));
	const named = lines.map(({ line, kind }) => `${line} ${kind}`).join(", ");
	const more = tally.total > lines.length ? "yes" : "no";
	const text = joinText([
		listed.text,
		...(counts ? [counts] : []),
		...(lines.length > 1 ? [model.text("search-lines", { lines: named, more })] : []),
		...(hit ? [matchHeader(hit, at.phrases), snippet(hit)] : []),
		model.text("search-call", { call: callText(call).text }),
	]);
	const { id, file, started, title } = listed.record;
	return {
		text,
		record: {
			id,
			file,
			started,
			title,
			total: tally.total,
			hidden: tally.hidden.record,
			first: hit ? matchRecord(hit, true) : null,
			lines,
			call,
		},
	};
}

/** The sessions in `source` that hold any of find's phrases, as the operation shows them. */
export async function searchSessions(
	io: Io,
	params: ReadParams,
	source: ListSource,
	home: string,
): Promise<Read<SearchRecord>> {
	const phrases = new Phrases(phrasesOf(params));
	// The session the agent is in is left out: its own words would match first, and it has them.
	const current = source.kind === "folder" ? source.current : undefined;
	const listed = await journalsOf(io, source);
	const all = listed.filter(journal => journal.file !== current);
	const searched = source.kind === "all" ? all.slice(0, ALL_LIMIT) : all;
	const { found, more } = await searchAll(io, searched, { params, phrases });
	const quoted = joinItems(
		phrases.texts.map(phrase => model.text("find-quoted", { phrase })),
		"join-or",
	);
	const what = {
		phrases: quoted?.text ?? "",
		scope: scope(source, home, { searched: searched.length, total: all.length, others: all.length < listed.length })
			.text,
	};
	const marks: Marks = source.kind === "folder" ? { current: source.current, parent: source.parent } : {};
	const at = { phrases, home, ...marks };
	const blocks: { text: ModelText; record: FoundRecord }[] = [];
	for (const f of found) blocks.push(await block(io, f, params, at));
	const data: SearchRecord = {
		output: "search",
		phrases: [...phrases.texts],
		searched: searched.length,
		sessions: blocks.map(b => b.record),
		more,
	};
	if (found.length === 0) return { text: model.text("search-none", what), data };
	const text = joinText(
		[
			model.text("search-found", { ...what, found: found.length + more }),
			...blocks.map(b => b.text),
			...(more > 0 ? [model.text("search-more", { more })] : []),
		],
		"paragraph",
	);
	return { text, data };
}
