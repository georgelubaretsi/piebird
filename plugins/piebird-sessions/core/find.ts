// A case-insensitive search for one phrase or several, over what the flags render, from the start
// or from a line: each match as a snippet, or with before/after as the entries around it
// (windows.ts); matches in what the flags hide are counted by where they are (hidden.ts).
// session_read's own calls and results aren't searched (own.ts).
import { joinText, type ModelText } from "../kit/core/model";
import { Hidden } from "./hidden";
import type { Item, Journal } from "./journal";
import { type Hit, matchHeader, matchIn, matchRecord, snippet } from "./match";
import { model } from "./model.gen";
import { withoutOwnCalls } from "./own";
import { callOf, callText, flagsOf, nextCall, phrasesOf, type ReadParams } from "./params";
import { Phrases } from "./phrases";
import type { Call, FindRecord, Read } from "./records";
import { AskCalls, type Flags, type Rendered, renderItem } from "./render";
import { joinItems } from "./text";
import { Windows, WINDOWS_CAP } from "./windows";

/**
 * Matches shown at most (about 4,000 characters of snippets); the rest are counted, with the call
 * that goes on from the next one.
 */
export const FIND_LIMIT = 20;

/** What a search found: every match counted, the first ones kept, and the hidden ones counted. */
export interface Tally {
	total: number;
	hits: Hit[];
	hidden: Hidden;
}

/** Told each entry the flags render, in order, with its match from the line searched from on. */
export type OnEntry = (entry: Rendered, hit: Hit | undefined) => void;

export interface ScanOptions {
	onEntry?: OnEntry;
	/** Stops at the first match, shown or hidden: enough to know the journal matches. */
	firstOnly?: boolean;
}

/** One item as searched, past the line searched from: the item without session_read's own calls, and its match. */
function searchedIn(item: Item, entry: Rendered | undefined, flags: Flags, at: { asks: AskCalls; phrases: Phrases }) {
	const searched = withoutOwnCalls(item);
	const seen = searched === item ? entry : searched && renderItem(searched, { ...flags, force: false }, at.asks);
	return { searched, hit: seen === undefined ? undefined : matchIn(seen, at.phrases) };
}

/** Counts an item as searched: a match, or what the flags hide. */
function count(tally: Tally, searched: Item, hit: Hit | undefined, asks: AskCalls): void {
	if (hit === undefined) tally.hidden.note(searched, asks);
	else if (tally.total++ < FIND_LIMIT) tally.hits.push(hit);
}

export async function scan(
	journal: Journal,
	params: ReadParams,
	phrases: Phrases,
	options: ScanOptions = {},
): Promise<Tally> {
	const flags = flagsOf(params);
	const at = { asks: new AskCalls(), phrases };
	const from = params.line ?? 1;
	const tally: Tally = { total: 0, hits: [], hidden: new Hidden(flags, phrases) };
	const none = { searched: undefined, hit: undefined };
	for (let item = await journal.next(); item !== undefined; item = await journal.next()) {
		at.asks.observe(item);
		const entry = renderItem(item, { ...flags, force: false }, at.asks);
		const { searched, hit } = item.line >= from ? searchedIn(item, entry, flags, at) : none;
		if (entry !== undefined) options.onEntry?.(entry, hit);
		if (searched !== undefined) count(tally, searched, hit, at.asks);
		if (options.firstOnly === true && tally.total + tally.hidden.total > 0) break;
	}
	if (params.line !== undefined && journal.count < params.line) throw journal.pastEnd();
	return tally;
}

/** How many matched, from where, and how many are shown, then what the flags hide. */
export function summary(params: ReadParams, tally: Tally, shown: number): ModelText {
	let line = model.text("find-count", { total: tally.total });
	if (params.line !== undefined) line = model.text("find-from", { count: line.text, from: params.line });
	if (shown < tally.total) line = model.text("find-shown", { count: line.text, shown });
	const hidden = tally.hidden.line();
	return hidden === undefined ? line : joinText([line, hidden]);
}

/** Raw lines shown: as many as fit in WINDOWS_CAP, at least one. */
function rawShown(hits: Hit[]): Hit[] {
	let size = 0;
	const shown: Hit[] = [];
	for (const hit of hits) {
		size += hit.entry.raw.length + 1;
		if (shown.length > 0 && size > WINDOWS_CAP) break;
		shown.push(hit);
	}
	return shown;
}

type Found = Read<FindRecord>;

function findRecord(
	journal: Journal,
	params: ReadParams,
	tally: Tally,
): Omit<FindRecord, "matches" | "next" | "windows"> {
	return {
		output: "find",
		session: params.session ?? "",
		file: journal.file,
		total: tally.total,
		hidden: tally.hidden.record,
	};
}

async function findSnippets(journal: Journal, params: ReadParams, phrases: Phrases): Promise<Found> {
	const tally = await scan(journal, params, phrases);
	const raw = params.raw === true;
	const hits = raw ? rawShown(tally.hits) : tally.hits;
	const [first, last] = [hits.at(0), hits.at(-1)];
	const next: Call | undefined =
		tally.total > hits.length && last !== undefined
			? callOf(params, { line: last.entry.line + 1, find: params.find })
			: undefined;
	const shown = raw
		? hits.map(hit => model.text("raw-line", { raw: hit.entry.raw }))
		: hits.map(hit => joinText([matchHeader(hit, phrases), snippet(hit)]));
	const calls = [
		...(next ? [model.text("find-more", { call: callText(next).text })] : []),
		...(first === undefined
			? []
			: [
					model.text("find-read", {
						call: nextCall({ ...params, find: undefined }, { line: first.entry.line }).text,
					}),
				]),
	];
	const nav = joinItems(calls, "join-dot");
	const body = shown.length > 0 ? [joinText(shown, raw ? "line" : "paragraph")] : [];
	return {
		text: joinText([...body, summary(params, tally, hits.length), ...(nav ? [nav] : [])]),
		data: {
			...findRecord(journal, params, tally),
			matches: hits.map(hit => matchRecord(hit, !raw)),
			next: next ?? null,
			windows: null,
		},
	};
}

async function findAround(journal: Journal, params: ReadParams, phrases: Phrases): Promise<Found> {
	const windows = new Windows(
		{
			before: params.before ?? 0,
			after: params.after ?? 0,
			raw: params.raw === true,
			whole: line => nextCall(params, { line }).text,
		},
		phrases,
	);
	const tally = await scan(journal, params, phrases, { onEntry: (entry, hit) => windows.add(entry, hit) });
	const next =
		windows.next === undefined
			? undefined
			: callOf(params, { line: windows.next, before: params.before, after: params.after, find: params.find });
	const body = windows.text();
	const { records, hits } = windows.records();
	return {
		text: joinText([
			...(body ? [body] : []),
			summary(params, tally, hits.length),
			...(next ? [model.text("find-more", { call: callText(next).text })] : []),
		]),
		data: {
			...findRecord(journal, params, tally),
			matches: hits.map(hit => matchRecord(hit, false)),
			next: next ?? null,
			windows: records,
		},
	};
}

/** The search `params` ask for, in one journal, after the heading naming it. */
export async function findEntries(journal: Journal, params: ReadParams, heading: ModelText): Promise<Found> {
	const phrases = new Phrases(phrasesOf(params));
	const around = params.before !== undefined || params.after !== undefined;
	const found = around ? await findAround(journal, params, phrases) : await findSnippets(journal, params, phrases);
	return { text: joinText([heading, found.text]), data: found.data };
}
