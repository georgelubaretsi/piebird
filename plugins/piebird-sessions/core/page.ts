// The entries before and after a line (or from the start, with no line), as many as asked,
// counting only entries the flags render, so a long tool loop doesn't eat a page; the line
// itself is always shown, whatever it holds.
import { joinText, type ModelText } from "../kit/core/model";
import type { Item, Journal } from "./journal";
import { model } from "./model.gen";
import { callOf, callText, flagsOf, nextCall, type ReadParams } from "./params";
import { type Call, type PageRecord, PREVIEW, type Read } from "./records";
import { AskCalls, type Flags, formatEntry, previewOf, type Rendered, renderItem } from "./render";
import { joinItems } from "./text";

/** A page, readable or raw, stops at the entry boundary before this many characters (one entry at least). */
export const PAGE_CAP = 20000;
/** Messages in a page when the call names no count. */
export const PAGE = 5;
/** Characters a page's records keep of all its entries' previews together. */
const PREVIEW_BUDGET = 4000;

interface Collected {
	before: Rendered[];
	target?: Rendered;
	after: Rendered[];
	/** False when the page stopped before the end of the session. */
	reachedEnd: boolean;
}

// Whether an entry the flags render follows; reads on until one does or the journal ends.
async function renderableAhead(journal: Journal, flags: Flags, asks: AskCalls): Promise<boolean> {
	for (let item = await journal.next(); item !== undefined; item = await journal.next()) {
		asks.observe(item);
		if (renderItem(item, { ...flags, force: false }, asks) !== undefined) return true;
	}
	return false;
}

interface Wanted {
	before: number;
	after: number;
	/** The line the page is around; 0 for a page from the start, infinity for one at the end. */
	target: number;
}

/** `before` without a line: the session's last entries. */
function fromEnd(params: ReadParams): boolean {
	return params.line === undefined && params.before !== undefined;
}

type Render = (item: Item, force: boolean) => Rendered | undefined;

/** Keeps the last `want.before` entries before the line. */
function noteBefore(found: Collected, item: Item, want: Wanted, render: Render): void {
	const entry = want.before > 0 ? render(item, false) : undefined;
	if (entry !== undefined) found.before.push(entry);
	if (found.before.length > want.before) found.before.shift();
}

/** Takes the line itself, shown whatever it holds, then the entries after it; true once it has enough. */
function noteFrom(found: Collected, item: Item, want: Wanted, render: Render): boolean {
	const isTarget = item.line === want.target && found.target === undefined;
	const entry = render(item, isTarget);
	if (isTarget) found.target = entry;
	else if (entry !== undefined) found.after.push(entry);
	return found.after.length >= want.after;
}

async function collect(journal: Journal, params: ReadParams, flags: Flags): Promise<Collected> {
	const asks = new AskCalls();
	const target = params.line ?? (fromEnd(params) ? Number.POSITIVE_INFINITY : 0);
	const want: Wanted = { before: params.before ?? 0, after: params.after ?? 0, target };
	const render: Render = (item, force) => renderItem(item, { ...flags, force }, asks);
	const found: Collected = { before: [], after: [], reachedEnd: true };
	for (let item = await journal.next(); item !== undefined; item = await journal.next()) {
		asks.observe(item);
		if (item.line < want.target) noteBefore(found, item, want, render);
		else if (noteFrom(found, item, want, render)) {
			found.reachedEnd = !(await renderableAhead(journal, flags, asks));
			break;
		}
	}
	if (params.line !== undefined && found.target === undefined) throw journal.pastEnd();
	return found;
}

/** The item at `index`, which the caller knows is there. */
function at<T>(items: readonly T[], index: number): T {
	const item = items[index];
	if (item === undefined) throw new RangeError(`no item ${index} of ${items.length}`);
	return item;
}

// Grows the page outward from the line, one entry a side at a time, until the cap.
function pageRange(blocks: string[], pivot: number): { low: number; high: number } {
	let [low, high] = [pivot, pivot];
	let size = at(blocks, pivot).length;
	const fits = (index: number) =>
		index >= 0 && index < blocks.length && size + 2 + at(blocks, index).length <= PAGE_CAP;
	let [earlier, later] = [true, true];
	while (earlier || later) {
		earlier &&= fits(low - 1);
		if (earlier) size += 2 + at(blocks, --low).length;
		later &&= fits(high + 1);
		if (later) size += 2 + at(blocks, ++high).length;
	}
	return { low, high };
}

/** A page as printed: its entries, the range of them shown, and how far the journal was read. */
interface Page {
	entries: Rendered[];
	low: number;
	high: number;
	found: Collected;
}

function leftOut({ entries, low, high }: Page): ModelText | undefined {
	const end = entries.length - 1;
	if (low === 0 && high === end) return undefined;
	const span = (from: number, to: number) => ({
		count: to - from + 1,
		first: at(entries, from).line,
		last: at(entries, to).line,
	});
	const spans = [
		...(low > 0 ? [model.text("page-span-earlier", span(0, low - 1))] : []),
		...(high < end ? [model.text("page-span-later", span(high + 1, end))] : []),
	];
	return model.text("page-left-out", { cap: PAGE_CAP, spans: joinItems(spans, "join-and")?.text ?? "" });
}

// The call for the entries before the page; undefined at the start of the session.
function earlierCall(page: Page, params: ReadParams): Call | undefined {
	const first = at(page.entries, page.low).line;
	const [wantBefore, wantAfter] = [params.before ?? 0, params.after ?? 0];
	const fullBefore = wantBefore === 0 ? first > 1 : page.found.before.length === wantBefore;
	const more = page.low > 0 || ((params.line !== undefined || fromEnd(params)) && fullBefore);
	return more ? callOf(params, { line: first, before: wantBefore || wantAfter || PAGE }) : undefined;
}

// The call for the entries after the page; undefined at the end of the session.
function laterCall(page: Page, params: ReadParams): Call | undefined {
	const more = page.high < page.entries.length - 1 || !page.found.reachedEnd;
	const after = params.after ?? params.before ?? PAGE;
	return more ? callOf(params, { line: at(page.entries, page.high).line, after }) : undefined;
}

function navigation(earlier: Call | undefined, later: Call | undefined, length: number): ModelText {
	return model.text("join-dot", {
		a: (earlier ? model.text("page-earlier", { call: callText(earlier).text }) : model.text("page-earlier-start"))
			.text,
		b: (later ? model.text("page-later", { call: callText(later).text }) : model.text("page-later-end", { length }))
			.text,
	});
}

function pageRecord(journal: Journal, params: ReadParams): PageRecord {
	const session = params.session ?? "";
	return {
		output: "page",
		session,
		file: journal.file,
		entries: [],
		first: null,
		last: null,
		earlier: null,
		later: null,
	};
}

/** The page `params` ask for, after the heading naming its journal. */
export async function pageEntries(journal: Journal, params: ReadParams, heading: ModelText): Promise<Read<PageRecord>> {
	const found = await collect(journal, params, flagsOf(params));
	const entries = [...found.before, ...(found.target ? [found.target] : []), ...found.after];
	if (entries.length === 0)
		return {
			text: joinText([heading, model.text("page-empty", { length: journal.count })]),
			data: pageRecord(journal, params),
		};
	const raw = params.raw === true;
	// A part cut short names the call that shows its entry whole: the line alone, with these flags.
	const whole = (line: number) => nextCall(params, { line }).text;
	const blocks = entries.map(entry => (raw ? model.text("raw-line", { raw: entry.raw }) : formatEntry(entry, whole)));
	// The page grows from the line, from the start, or back from the end.
	const pivot = found.target === undefined && fromEnd(params) ? entries.length - 1 : found.before.length;
	const { low, high } = pageRange(
		blocks.map(b => b.text),
		pivot,
	);
	const page: Page = { entries, low, high, found };
	const [first, last] = [at(entries, low).line, at(entries, high).line];
	const shown = joinText(blocks.slice(low, high + 1), raw ? "line" : "paragraph");
	const range = model.text("page-lines", {
		first,
		last,
		count: high - low + 1,
	});
	const cap = leftOut(page);
	const [earlier, later] = [earlierCall(page, params), laterCall(page, params)];
	const text = joinText([heading, shown, range, ...(cap ? [cap] : []), navigation(earlier, later, journal.count)]);
	// Previews share a budget, so a page of many short entries keeps its records small.
	const length = Math.min(PREVIEW, Math.floor(PREVIEW_BUDGET / (high - low + 1)));
	const records = entries.slice(low, high + 1).map(entry => ({
		line: entry.line,
		kind: entry.entryKind,
		timestamp: entry.timestamp || null,
		tools: entry.tools,
		preview: previewOf(entry, raw, length),
	}));
	return {
		text,
		data: {
			...pageRecord(journal, params),
			entries: records,
			first,
			last,
			earlier: earlier ?? null,
			later: later ?? null,
		},
	};
}
