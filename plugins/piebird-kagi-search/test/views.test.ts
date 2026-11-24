// How kagi_search and kagi_batch_search look in omp, from their real calls answered by the vault's
// golden replies: the head names the queries, not `queries=[2 items]`; results become source cards
// in Tern and numbered rows in a terminal that never overflow; a failure shows its error; and what
// a web page says can't reach the terminal as control characters.
import type { Surroundings } from "../src/index";
import type { Lines, ToolView, ViewNode, ViewResult, ViewTheme } from "../kit/omp/views";
import { describe, expect, test } from "bun:test";
import { kagiInOmp } from "../src/index";
import { describeResult, renderResult } from "../src/views";
import { goldenIo } from "./golden";

interface Tool {
	readonly name: string;
	execute(...args: unknown[]): Promise<ViewResult>;
	describeCall?(args: unknown): ToolView;
	describeResult?(result: ViewResult, options: unknown, args?: unknown): ToolView;
	renderCall?(args: unknown, options: unknown, theme: ViewTheme): Lines;
	renderResult?(result: ViewResult, options: { expanded?: boolean }, theme: ViewTheme, args?: unknown): Lines;
}

/** The Kagi tools omp gets, answered by the golden replies. */
function kagiTools(): Map<string, Tool> {
	const tools = new Map<string, Tool>();
	const pi = {
		setLabel: () => undefined,
		registerTool: (t: Tool) => void tools.set(t.name, t),
		on: () => undefined,
		getActiveTools: () => [],
		setActiveTools: async () => undefined,
	};
	const at: Surroundings = {
		io: goldenIo(),
		home: "/home/ada",
		plugin: "/plugin",
		windows: false,
		ompChoice: () => ({}),
	};
	Reflect.apply(kagiInOmp, undefined, [pi, at]);
	return tools;
}

const TOOLS = kagiTools();

function tool(name: string): Tool {
	const found = TOOLS.get(name);
	if (found === undefined) throw new Error(`no ${name}`);
	return found;
}

/** A call's view in Tern once answered, as omp asks for it. */
async function viewOf(name: string, args: Readonly<Record<string, unknown>>): Promise<ToolView> {
	const t = tool(name);
	const result = await t.execute("call-1", args, undefined, undefined, { cwd: "/work" });
	if (t.describeResult === undefined) throw new Error(`${name} has no result view`);
	return t.describeResult(result, {}, args);
}

/** A node and every node under it, depth first. */
function walk(n: ViewNode): ViewNode[] {
	return [n, ...(n.c ?? []).flatMap(walk)];
}

/** Every node of a view's body, depth first. */
function nodes(view: ToolView): ViewNode[] {
	return (view.body ?? []).flatMap(walk);
}

function cards(view: ToolView): ViewNode[] {
	return nodes(view).filter(n => n.p?.role === "omp.tool.source");
}

/** A theme that styles nothing, to measure rows as the terminal shows them. */
const BARE: ViewTheme = { fg: (_token, text) => text, bold: text => text };
/** A theme that names each token, to see what is styled how. */
const TAGGED: ViewTheme = { fg: (token, text) => `<${token}>${text}</${token}>`, bold: text => text };

const SEARCH = { query: "go http client timeout" };
const BATCH = { queries: ["go http client timeout", "go context deadline"], limit: 3 };

describe("in Tern", () => {
	test("kagi_search: the query and how many results in the head, a linked card per result", async () => {
		const view = await viewOf("kagi_search", SEARCH);
		expect(view.tool).toMatchObject({ title: "Kagi search", target: "go http client timeout", targetKind: "query" });
		expect(view.tool.meta?.[0]).toMatch(/^\d+ results$/);
		const all = cards(view);
		expect(all.length).toBe(Number.parseInt(view.tool.meta?.[0] ?? "", 10));
		expect(all[0]?.p?.href).toBe("https://blog.cloudflare.com/the-complete-guide-to-golang-net-http-timeouts/");
		expect(JSON.stringify(all[0])).toContain("blog.cloudflare.com · 2016-06-29");
	});

	test("kagi_batch_search: both queries and the counts in the head, each query over its own cards", async () => {
		const view = await viewOf("kagi_batch_search", BATCH);
		expect(view.tool.target).toBe("go http client timeout · go context deadline");
		expect(view.tool.meta).toEqual(["2 queries · 6 results"]);
		const grids = (view.body ?? []).filter(n => n.p?.role === "omp.tool.sources");
		expect(grids.map(g => g.c?.length)).toEqual([3, 3]);
		const queryTitles = (view.body ?? []).filter(n => n.k === "text").map(n => JSON.stringify(n.p?.spans));
		expect(queryTitles).toHaveLength(2);
		expect(queryTitles[0]).toContain("go http client timeout");
		expect(queryTitles[1]).toContain("go context deadline");
	});

	test("while it runs: the head alone, on one line", () => {
		const call = tool("kagi_batch_search").describeCall?.(BATCH);
		expect(call).toEqual({
			tool: {
				title: "Kagi search",
				target: "go http client timeout · go context deadline",
				targetKind: "query",
				meta: ["2 queries"],
			},
			inline: true,
		});
	});

	test("a failed call shows its error in the error tone", async () => {
		const view = await viewOf("kagi_search", { query: "rust async runtime" });
		expect(view.tone).toBe("error");
		expect(JSON.stringify(view.body)).toContain("Kagi");
	});

	test("no results is a note and a warning; results the data lacks fall back to the answer's text", () => {
		const empty = describeResult({ content: [{ type: "text", text: "" }], details: { results: [] } }, {}, SEARCH);
		expect(empty.tone).toBe("warning");
		expect(JSON.stringify(empty.body)).toContain("No results");
		const bare = describeResult({ content: [{ type: "text", text: "1. Something" }] }, {}, SEARCH);
		expect(JSON.stringify(bare.body)).toContain("1. Something");
	});

	test("only web addresses are linked, and a page's title can't carry control characters", () => {
		const details = {
			results: [
				{ title: "evil\u001b]8;;x\u0007title", url: "javascript:alert(1)", snippet: "s\u009b2J" },
				{ title: "ok", url: "https://example.com/a" },
			],
		};
		const view = describeResult({ content: [], details }, {}, SEARCH);
		const [evil, ok] = cards(view);
		expect(evil?.p?.href).toBeUndefined();
		expect(ok?.p?.href).toBe("https://example.com/a");
		expect(JSON.stringify(view)).not.toMatch(/\\u001b|\\u0007|\\u009b/);
	});
});

describe("in a terminal", () => {
	const longTitle = {
		title: "日本語 ".repeat(30),
		url: "https://www.example.jp/x",
		snippet: "word ".repeat(80),
		date: "2026-01-02",
	};
	const many = { results: Array.from({ length: 8 }, (_, i) => ({ ...longTitle, url: `https://site${i}.example/` })) };
	const result: ViewResult = { content: [], details: many };

	test("no row is wider than the terminal, folded or expanded, at any width", () => {
		// An unbroken token wider than the row, at the start and in the middle of what wraps.
		const token = "x".repeat(200);
		const tokens = { results: [{ ...longTitle, title: token, snippet: `${token} a b ${token} c d e f ${token}` }] };
		const answers: ViewResult[] = [
			result,
			{ content: [], details: tokens },
			{ content: [{ type: "text", text: `${token} failed ${token} again ${token} and ${token}` }], isError: true },
			{ content: [{ type: "text", text: `${token} ${token} ${token} ${token} ${token} ${token} ${token}` }] },
		];
		for (const answer of answers)
			for (const expanded of [false, true])
				for (let width = 8; width <= 120; width += 7) {
					const rows = renderResult(answer, { expanded }, BARE, SEARCH).render(width);
					for (const row of rows) expect(Bun.stringWidth(row)).toBeLessThanOrEqual(width);
				}
	});

	test("folded: the head, five results with their site and date, and how many more", () => {
		const rows = renderResult(result, {}, BARE, SEARCH).render(100);
		expect(rows[0]).toStartWith("Kagi search go http client timeout");
		expect(rows[0]).toEndWith("8 results");
		expect(rows.filter(r => /^\d+\. /.test(r)).length).toBe(5);
		expect(rows).toContain("   site0.example · 2026-01-02");
		expect(rows.at(-1)).toBe("3 more results");
	});

	test("expanded: every result, each with its excerpt, dimmed", () => {
		const rows = renderResult(result, { expanded: true }, TAGGED, SEARCH).render(100);
		expect(rows.filter(r => r.startsWith("<muted>") && /^<muted>\d+\. /.test(r)).length).toBe(8);
		expect(rows.some(r => r.includes("<dim>word word"))).toBe(true);
	});

	test("a batch names each query over its results; a failure shows its error", async () => {
		const t = tool("kagi_batch_search");
		const answer = await t.execute("call-1", BATCH, undefined, undefined, { cwd: "/work" });
		const rows = t.renderResult?.(answer, {}, TAGGED, BATCH).render(100) ?? [];
		expect(rows.filter(r => r.startsWith("<accent>go "))).toEqual([
			"<accent>go http client timeout</accent>",
			"<accent>go context deadline</accent>",
		]);
		const failed = renderResult(
			{ content: [{ type: "text", text: "Kagi said no" }], isError: true },
			{},
			TAGGED,
			SEARCH,
		);
		expect(failed.render(100)).toContain("<error>Kagi said no</error>");
	});

	test("what a page says reaches the terminal without control characters", () => {
		const hostile = { results: [{ title: "a\u001b[2Jb", url: "https://x.example", snippet: "c\u0007d", date: "" }] };
		const rows = renderResult({ content: [], details: hostile }, { expanded: true }, BARE, SEARCH).render(80);
		// oxlint-disable-next-line no-control-regex -- finding control characters is the point
		expect(rows.join("\n")).not.toMatch(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/);
	});
});
