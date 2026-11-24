// How kagi_search and kagi_batch_search look in omp. In Tern: a head with the query (a batch's
// queries) and the number of results, then the results as the source cards omp's own web search
// draws (roles omp.tool.sources and omp.tool.source, which Tern lays out as a grid; excerpts show
// while the call is open), under each query's name for a batch. In a terminal: the same head, then
// a numbered line per result with its site and date, five per query while folded and every one
// with its excerpt when expanded. Without these, omp shows its generic card: `queries=[3 items]`.
import type { Fields } from "../core/data";
import type { Lines, ToolLook, ToolView, ViewHead, ViewNode, ViewResult, ViewTheme } from "../kit/omp/views";
import { fieldsOf, itemsAt, textAt, textsAt } from "../core/data";
import { errorBody, fit, lines, node, note, plain, resultText, span, text } from "../kit/omp/views";

const TITLE = "Kagi search";
/** Excerpt lines a source card shows while the call is open, as omp's own web search. */
const EXCERPT_LINES = 3;
/** Results per query a folded terminal view lists. */
const FOLDED = 5;

interface Hit {
	readonly title: string;
	readonly url: string;
	readonly snippet: string;
	readonly date: string;
}

/** One query's results; kagi_search's answer is one batch. */
interface Batch {
	readonly query: string;
	readonly hits: readonly Hit[];
}

/** The queries a call asked for: kagi_search's one, or a batch's. */
export function queriesOf(args: unknown): string[] {
	const f = fieldsOf(args);
	const one = textAt(f, "query");
	return one ? [one] : textsAt(f, "queries").filter(Boolean);
}

function hitsOf(f: Fields): Hit[] {
	return itemsAt(f, "results").map(r => ({
		title: textAt(r, "title"),
		url: textAt(r, "url"),
		snippet: textAt(r, "snippet"),
		date: textAt(r, "date"),
	}));
}

/** The answer's batches, from the call's data; none when it carries no results (a reply from elsewhere). */
export function batchesOf(details: unknown, queries: readonly string[]): Batch[] | undefined {
	const f = fieldsOf(details);
	if (Array.isArray(f.batches))
		return itemsAt(f, "batches").map(b => ({ query: textAt(b, "query"), hits: hitsOf(b) }));
	if (Array.isArray(f.results)) return [{ query: queries[0] ?? "", hits: hitsOf(f) }];
	return undefined;
}

function count(n: number, one: string, many: string): string {
	return `${n} ${n === 1 ? one : many}`;
}

/** The facts after the head's queries: how many queries (a batch) and results. */
function facts(queries: readonly string[], batches: readonly Batch[] | undefined): string[] {
	const parts = queries.length > 1 ? [count(queries.length, "query", "queries")] : [];
	if (batches !== undefined)
		parts.push(
			count(
				batches.reduce((sum, b) => sum + b.hits.length, 0),
				"result",
				"results",
			),
		);
	return parts;
}

function head(queries: readonly string[], batches?: readonly Batch[]): ViewHead {
	const meta = facts(queries, batches);
	return {
		title: TITLE,
		...(queries.length > 0 ? { target: plain(queries.join(" · ")), targetKind: "query" as const } : {}),
		...(meta.length > 0 ? { meta: [meta.join(" · ")] } : {}),
	};
}

/** `url` when it is a web address a link may open; nothing else is linked. */
function webUrl(url: string): string | undefined {
	try {
		const { protocol } = new URL(url);
		return protocol === "https:" || protocol === "http:" ? url : undefined;
	} catch {
		return undefined;
	}
}

/** The site a result is on: its host without `www.`. */
export function siteOf(url: string): string {
	try {
		return new URL(url).hostname.replace(/^www\./, "");
	} catch {
		return "";
	}
}

/** One result as omp's source card: the site's initial, the linked title, `site · date`, the excerpt. */
function sourceCard(hit: Hit, index: number): ViewNode {
	const href = webUrl(hit.url);
	const site = siteOf(hit.url);
	const meta = [site, hit.date].filter(Boolean).join(" · ");
	const children = [
		node("badge", { text: plain((site[0] ?? "?").toUpperCase()), title: plain(site) || undefined }),
		text([span(hit.title || hit.url || "Untitled", "link", href)], { lines: 2, truncate: "end" }),
		...(meta ? [text([span(meta, "muted")], { lines: 1 })] : []),
		...(hit.snippet
			? [text([span(hit.snippet, "muted")], { role: "omp.tool.excerpt", wrap: "word", lines: EXCERPT_LINES })]
			: []),
	];
	return node("row", { gap: "sm", align: "baseline", role: "omp.tool.source", href }, children, `${index}:${hit.url}`);
}

function sourceGrid(batch: Batch, key: string): ViewNode {
	return batch.hits.length > 0
		? node("col", { role: "omp.tool.sources" }, batch.hits.map(sourceCard), key)
		: note("No results");
}

/** The body: a single search's cards, or each batch's query over its cards. */
function body(batches: readonly Batch[], batched: boolean): ViewNode[] {
	if (!batched) return batches.map((b, i) => sourceGrid(b, `sources-${i}`));
	return batches.flatMap((b, i) => [
		text([span(b.query, "toolTitle")], { lines: 1, truncate: "end" }),
		sourceGrid(b, `sources-${i}`),
	]);
}

/** The view in Tern while the call runs: its head alone. */
export function describeCall(args: unknown): ToolView {
	return { tool: head(queriesOf(args)), inline: true };
}

/** The view in Tern once the answer is in. */
export function describeResult(result: ViewResult, _options: unknown, args?: unknown): ToolView {
	const queries = queriesOf(args);
	if (result.isError === true)
		return { tool: head(queries), tone: "error", body: errorBody(result, `${TITLE} failed`) };
	const batches = batchesOf(result.details, queries);
	if (batches === undefined) return { tool: head(queries), body: [note(resultText(result) || "No results")] };
	return {
		tool: head(queries, batches),
		...(batches.every(b => b.hits.length === 0) ? { tone: "warning" as const } : {}),
		body: body(batches, queries.length > 1 || batches.length > 1),
	};
}

/**
 * The head as one terminal row of at most `width` columns: the title, the queries, then the facts
 * when they fit beside at least a few of the queries' columns; a narrower row cuts the title too.
 */
function headRow(width: number, theme: ViewTheme, queries: readonly string[], batches?: readonly Batch[]): string {
	const title = fit(`${TITLE} `, width);
	const counts = facts(queries, batches).join(" · ");
	const room = width - Bun.stringWidth(title);
	const meta = counts && room >= Bun.stringWidth(counts) + 2 + 8 ? counts : "";
	const shown = fit(plain(queries.join(" · ")), room - (meta ? Bun.stringWidth(meta) + 2 : 0));
	return `${theme.fg("toolTitle", theme.bold(title))}${theme.fg("accent", shown)}${meta ? `  ${theme.fg("muted", meta)}` : ""}`;
}

/** `text` wrapped at spaces into rows of at most `width` columns, at most `max` of them. */
function wrapped(textToWrap: string, width: number, max: number): string[] {
	const rows: string[] = [];
	let row = "";
	for (const word of plain(textToWrap).split(/\s+/).filter(Boolean)) {
		const next = row ? `${row} ${word}` : word;
		if (Bun.stringWidth(next) <= width) row = next;
		else {
			if (row) rows.push(row);
			row = word;
		}
	}
	if (row) rows.push(row);
	// A word wider than the row stays whole above: fit cuts it, in every row kept.
	const fitted = rows.map(r => fit(r, width));
	return rows.length > max ? [...fitted.slice(0, max - 1), fit(`${rows[max - 1]} …`, width)] : fitted;
}

/** A batch's rows: its query (several in the call), then each result's number, title, site and date. */
function batchRows(
	batch: Batch,
	width: number,
	theme: ViewTheme,
	o: { batched: boolean; expanded: boolean },
): string[] {
	const rows = o.batched ? [theme.fg("accent", fit(plain(batch.query), width))] : [];
	if (batch.hits.length === 0) return [...rows, theme.fg("muted", fit("No results", width))];
	const shown = o.expanded ? batch.hits : batch.hits.slice(0, FOLDED);
	shown.forEach((hit, i) => {
		const n = `${i + 1}. `;
		const pad = " ".repeat(n.length);
		rows.push(`${theme.fg("muted", n)}${theme.fg("text", fit(plain(hit.title || hit.url), width - n.length))}`);
		const meta = [siteOf(hit.url), hit.date].filter(Boolean).join(" · ");
		if (meta) rows.push(`${pad}${theme.fg("muted", fit(plain(meta), width - pad.length))}`);
		if (o.expanded && hit.snippet)
			rows.push(...wrapped(hit.snippet, width - pad.length, EXCERPT_LINES).map(r => `${pad}${theme.fg("dim", r)}`));
	});
	const more = batch.hits.length - shown.length;
	if (more > 0) rows.push(theme.fg("muted", fit(count(more, "more result", "more results"), width)));
	return rows;
}

/** The terminal view while the call runs: the head row. */
export function renderCall(args: unknown, _options: unknown, theme: ViewTheme): Lines {
	const queries = queriesOf(args);
	return lines(width => [headRow(width, theme, queries)]);
}

/** The terminal view once the answer is in: the head row, then the results or the error. */
export function renderResult(
	result: ViewResult,
	options: { expanded?: boolean },
	theme: ViewTheme,
	args?: unknown,
): Lines {
	const queries = queriesOf(args);
	return lines(width => {
		if (result.isError === true)
			return [
				headRow(width, theme, queries),
				...wrapped(resultText(result), width, 6).map(r => theme.fg("error", r)),
			];
		const batches = batchesOf(result.details, queries);
		if (batches === undefined)
			return [headRow(width, theme, queries), ...wrapped(resultText(result) || "No results", width, 6)];
		const o = { batched: queries.length > 1 || batches.length > 1, expanded: options.expanded === true };
		return [headRow(width, theme, queries, batches), ...batches.flatMap(b => batchRows(b, width, theme, o))];
	});
}

/** The look of each search tool, by operation id. */
export const looks: Readonly<Record<string, ToolLook>> = {
	search: { describeCall, describeResult, renderCall, renderResult },
	"batch-search": { describeCall, describeResult, renderCall, renderResult },
};
