import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { rootsOf } from "../core/lookup";
import { WINDOWS_CAP } from "../core/windows";
import { readParams } from "../core/params";
import { readSession } from "../core/read";
import { ALL_LIMIT, SEARCH_LIMIT } from "../core/search";
import { bunIo } from "../kit/bun/io";
import { at, message, Sessions, writePages } from "./fixtures";

let sessions: Sessions;

beforeEach(() => {
	sessions = new Sessions();
});

afterEach(() => sessions.cleanup());

const id = (prefix: string) => `${prefix}-bbbb-cccc-dddd-eeeeeeeeeeee`;
/** A full id as lists and their calls show it: its first 13 characters. */
const short = (prefix: string) => id(prefix).slice(0, 13);
const stamp = (minute: number) => `2026-09-02T10-${String(minute).padStart(2, "0")}-00-000Z`;
const started = (minute: number) => `2026-09-02T10:${String(minute).padStart(2, "0")}:00.000Z`;
const headers = (lines: string[]) => lines.filter(line => line.startsWith("line ") || line.startsWith("around "));
const SKIPPED = "(subagents' journals, in each session's folder, aren't searched)";

/** A session with the phrase "cart cache" in each place a journal line can hold it. */
function everywhere(prefix: string, minute: number): string[] {
	return sessions.write(
		prefix,
		[
			{ type: "session", timestamp: at(0) },
			{ type: "title", title: "The cart cache" },
			message(1, "user", "Add a Cart Cache, please"),
			message(2, "assistant", [{ type: "thinking", thinking: "a cart cache keyed by user" }]),
			message(3, "assistant", [
				{ type: "toolCall", id: "c1", name: "bash", arguments: { command: "rg 'cart cache'" } },
			]),
			message(4, "toolResult", [{ type: "text", text: "src/cart.ts: // cart cache here" }], {
				toolCallId: "c1",
				toolName: "bash",
			}),
			message(5, "assistant", [
				{ type: "thinking", thinking: "the cart cache is done" },
				{ type: "text", text: "The cart cache is in." },
			]),
		],
		stamp(minute),
	);
}

describe("session_read find, matches the flags hide", () => {
	test("counts each hidden match by where it is, with the flag that shows it", async () => {
		everywhere("01a0aaaa", 1);
		const plain = await sessions.read({ session: "01a0aaaa", find: "cart cache" });
		// Thinking shows by default; a tool call shows only its name, so the phrase in its arguments is hidden.
		expect(headers(plain)).toEqual([
			`line 3 · user message · ${at(1)}`,
			`line 4 · assistant · ${at(2)}`,
			`line 7 · assistant · ${at(5)}`,
		]);
		expect(plain.slice(-3, -1)).toEqual([
			"3 matches",
			"+2 in tool calls or results (tools: true) · 1 elsewhere in the journal (on line 2; raw: true shows it)",
		]);

		// The reply holds the phrase in its text and its thinking: counted once, as the agent's.
		const user = await sessions.read({ session: "01a0aaaa", find: "cart cache", user: true });
		expect(user.slice(-3, -1)).toEqual([
			"1 match",
			"+2 in the agent's messages (without user) · 2 in tool calls or results (tools: true, without user) · 1 elsewhere in the journal (on line 2; raw: true shows it)",
		]);

		const all = await sessions.read({ session: "01a0aaaa", find: "cart cache", tools: true });
		expect(all.slice(-3, -1)).toEqual(["5 matches", "+1 elsewhere in the journal (on line 2; raw: true shows it)"]);
	});

	test("says nothing is hidden when nothing is, and counts from the line searched from", async () => {
		everywhere("01a0aaaa", 1);
		expect(await sessions.read({ session: "01a0aaaa", find: "keyed by" })).toEqual([
			sessions.heading("01a0aaaa"),
			`line 4 · assistant · ${at(2)}`,
			"[thinking] a cart cache keyed by user",
			"1 match",
			'read one: session_read {"session":"01a0aaaa","line":4}',
		]);
		const from = await sessions.read({ session: "01a0aaaa", find: "cart cache", line: 5 });
		expect(from.slice(-3, -1)).toEqual(["1 match from line 5", "+2 in tool calls or results (tools: true)"]);
		expect(await sessions.read({ session: "01a0aaaa", find: "nowhere" })).toEqual([
			sessions.heading("01a0aaaa"),
			"0 matches",
		]);
	});
});

/** `count` user messages, `note 0`…; those at `targets` also say "target". */
function notes(count: number, targets: number[], text = (i: number) => `note ${i}`): void {
	sessions.write("01a0bbbb", [
		{ type: "session", timestamp: at(0) },
		...Array.from({ length: count }, (_, i) =>
			message(1, "user", targets.includes(i) ? `${text(i)} target` : text(i)),
		),
	]);
}

describe("session_read find with before and after", () => {
	test("shows the entries around each match, windows apart when they don't touch", async () => {
		notes(10, [2, 7]);
		const lines = await sessions.read({ session: "01a0bbbb", find: "target", before: 1, after: 1 });
		expect(lines).toEqual([
			sessions.heading("01a0bbbb"),
			"around the match on line 4:",
			`line 3 · user message · ${at(1)}`,
			"note 1",
			"",
			`line 4 · user message · ${at(1)}`,
			"note 2 target",
			"",
			`line 5 · user message · ${at(1)}`,
			"note 3",
			"",
			"around the match on line 9:",
			`line 8 · user message · ${at(1)}`,
			"note 6",
			"",
			`line 9 · user message · ${at(1)}`,
			"note 7 target",
			"",
			`line 10 · user message · ${at(1)}`,
			"note 8",
			"2 matches",
		]);
	});

	test("merges windows that overlap or touch, counting only entries the flags render", async () => {
		writePages(sessions);
		// Rendered by default: lines 2, 3, 4, 6, 8, 10, 11, 12, 13; the tool results are not, so the
		// windows around 10 and 13 touch through 11 and 12, and the one around 3 stops at 4, apart.
		const lines = await sessions.read({ session: "01a0cccc", find: "reply", before: 1, after: 1 });
		expect(headers(lines)).toEqual([
			"around the match on line 3:",
			`line 2 · user message · ${at(1)}`,
			`line 3 · assistant · ${at(2)}`,
			`line 4 · assistant · ${at(3)}`,
			"around the matches on lines 10, 13:",
			`line 8 · assistant · ${at(7)}`,
			`line 10 · assistant · ${at(9)}`,
			`line 11 · user message · ${at(10)}`,
			`line 12 · assistant · ${at(11)}`,
			`line 13 · assistant · ${at(12)}`,
		]);
		notes(10, [2, 4]);
		const touching = await sessions.read({ session: "01a0bbbb", find: "target", after: 1 });
		expect(headers(touching)).toEqual([
			"around the matches on lines 4, 6:",
			`line 4 · user message · ${at(1)}`,
			`line 5 · user message · ${at(1)}`,
			`line 6 · user message · ${at(1)}`,
			`line 7 · user message · ${at(1)}`,
		]);
	});

	test("takes the entries before the line searched from, and raw lines with raw", async () => {
		notes(10, [2, 7]);
		const from = await sessions.read({ session: "01a0bbbb", find: "target", line: 5, before: 2 });
		expect(headers(from)).toEqual([
			"around the match on line 9:",
			`line 7 · user message · ${at(1)}`,
			`line 8 · user message · ${at(1)}`,
			`line 9 · user message · ${at(1)}`,
		]);
		expect(from.at(-1)).toBe("1 match from line 5");
		const journal = fs.readFileSync(sessions.file("01a0bbbb"), "utf8").split("\n");
		const raw = await sessions.read({ session: "01a0bbbb", find: "target", after: 1, raw: true });
		expect(raw).toEqual([sessions.heading("01a0bbbb"), ...journal.slice(3, 5), ...journal.slice(8, 10), "2 matches"]);
	});

	test("stops near its cap at an entry boundary, with the call to go on from the next match", async () => {
		notes(40, [...Array(40).keys()], i => `note ${i} ${"x".repeat(1400)}`);
		const lines = await sessions.read({ session: "01a0bbbb", find: "target", before: 1 });
		const shown = lines.filter(line => line.startsWith("line ")).length;
		expect(shown).toBeGreaterThan(1);
		expect(shown).toBeLessThan(40);
		expect(lines.slice(1, -2).join("\n").length).toBeLessThanOrEqual(WINDOWS_CAP + 100);
		expect(lines.slice(-2)).toEqual([
			`40 matches, the first ${shown} shown`,
			`more: session_read {"session":"01a0bbbb","line":${shown + 2},"before":1,"find":"target"}`,
		]);
		// Going on repeats no match and shows the one the cap left out.
		const next = await sessions.read({ session: "01a0bbbb", find: "target", before: 1, line: shown + 2 });
		expect(headers(next)[0]).toStartWith(`around the matches on lines ${shown + 2}, ${shown + 3}, `);
		expect(next.find(line => line.startsWith("line "))).toBe(`line ${shown + 1} · user message · ${at(1)}`);
	});

	test("shows the snippet of a match the page cut out of its entry", async () => {
		const long = `${"a".repeat(1000)} needle ${"b".repeat(1000)}`;
		sessions.write("01a0bbbb", [{ type: "session", timestamp: at(0) }, message(1, "user", long)]);
		const lines = await sessions.read({ session: "01a0bbbb", find: "needle", after: 1 });
		expect(lines.at(-2)).toBe(`the match, in the part left out: …${"a".repeat(119)} needle ${"b".repeat(119)}…`);
	});
});

describe("session_read find, several phrases", () => {
	test("matches any phrase, each match naming its own", async () => {
		writePages(sessions);
		const lines = await sessions.read({ session: "01a0cccc", find: ["FIRST", "second question"] });
		expect(headers(lines)).toEqual([
			`line 2 · user message · ${at(1)} · matches "FIRST"`,
			`line 3 · assistant · ${at(2)} · matches "FIRST"`,
			`line 11 · user message · ${at(10)} · matches "second question"`,
		]);
		expect(lines.at(-2)).toBe("3 matches");
		const around = await sessions.read({ session: "01a0cccc", find: ["first reply", "third"], after: 1 });
		expect(headers(around)).toEqual([
			'around the match on line 3 ("first reply"):',
			`line 3 · assistant · ${at(2)}`,
			`line 4 · assistant · ${at(3)}`,
			'around the match on line 13 ("third"):',
			`line 13 · assistant · ${at(12)}`,
		]);
		expect(await sessions.read({ session: "01a0cccc", find: ["third reply"] })).toEqual(
			await sessions.read({ session: "01a0cccc", find: "third reply" }),
		);
	});

	test("refuses an empty list, or one with something other than text", () => {
		for (const find of [[], ["a", 1]])
			expect(() => readParams({ session: "01a0cccc", find })).toThrow("find takes text, or a list of texts");
	});
});

/** A small session whose user says `text`, started `minute` minutes past ten. */
function said(prefix: string, minute: number, text: string): void {
	sessions.write(prefix, [{ type: "session", timestamp: at(0) }, message(1, "user", text)], stamp(minute));
}

describe("session_read find without a session", () => {
	test("finds the phrase in an older session than the list shows", async () => {
		said("01a00000", 0, "We picked Redis for the cart.");
		for (let i = 1; i <= 21; i++) said(`01a0${String(i).padStart(4, "0")}`, i, `chat ${i}`);
		expect(await sessions.read({ find: "redis" })).toEqual([
			`"redis" is in 1 of the 22 sessions in ${sessions.folder}, newest first ${SKIPPED}:`,
			"",
			`- ${short("01a00000")} · ${started(0)} · first prompt: We picked Redis for the cart.`,
			"1 match",
			`line 2 · user message · ${at(1)}`,
			"We picked Redis for the cart.",
			`search it: session_read {"session":"${short("01a00000")}","find":"redis"}`,
		]);
	});

	test("says when no session holds it, not counting subagents' journals", async () => {
		said("01a0aaaa", 1, "nothing here");
		const sub = path.join(sessions.folder, `${stamp(1)}_${id("01a0aaaa")}`);
		fs.mkdirSync(sub);
		fs.writeFileSync(path.join(sub, "Helper.jsonl"), `${JSON.stringify(message(1, "user", "redis"))}\n`);
		expect(await sessions.read({ find: "redis" })).toEqual([
			`"redis" is in none of 1 session in ${sessions.folder} ${SKIPPED}.`,
		]);
	});

	test("leaves out the session the agent is in, whose own words would match first", async () => {
		said("01a0aaaa", 1, "We picked Redis for the cart.");
		said("01a0bbbb", 2, "Where did we pick Redis?");
		const lines = await sessions.read({ find: "redis" }, sessions.file("01a0bbbb", stamp(2)));
		expect(lines[0]).toBe(
			`"redis" is in 1 of 1 other session in ${sessions.folder} (not this one), newest first ${SKIPPED}:`,
		);
		expect(lines.filter(line => line.startsWith("- "))).toEqual([
			`- ${short("01a0aaaa")} · ${started(1)} · first prompt: We picked Redis for the cart.`,
		]);
	});

	test("finds a phrase the journal holds escaped as JSON, in any case", async () => {
		said("01a0aaaa", 1, 'He said "Cart Cache"\nthen left \\ early');
		said("01a0bbbb", 2, "He said Cart Cache");
		for (const find of ['said "cart cache"', 'cache"\nthen', "left \\ early"]) {
			const found = (await sessions.read({ find })).filter(line => line.startsWith("- "));
			expect(found).toEqual([
				`- ${short("01a0aaaa")} · ${started(1)} · first prompt: He said "Cart Cache" then left \\ early`,
			]);
		}
	});

	test("shows each session holding it newest first, with hidden matches, the flags carried into the call", async () => {
		everywhere("01a0aaaa", 1);
		said("01a0bbbb", 2, "no match");
		said("01a0cccc", 3, 'He said "Cart Cache" twice');
		const lines = await sessions.read({ find: "cart cache", user: true }, path.join(sessions.folder, "x"));
		expect(lines).toEqual([
			`"cart cache" is in 2 of the 3 sessions in ${sessions.folder}, newest first ${SKIPPED}:`,
			"",
			`- ${short("01a0cccc")} · ${started(3)} · first prompt: He said "Cart Cache" twice`,
			"1 match",
			`line 2 · user message · ${at(1)}`,
			'He said "Cart Cache" twice',
			`search it: session_read {"session":"${short("01a0cccc")}","find":"cart cache","user":true}`,
			"",
			`- ${short("01a0aaaa")} · ${started(1)} · The cart cache · first prompt: Add a Cart Cache, please`,
			"1 match · +2 in the agent's messages (without user) · 2 in tool calls or results (tools: true, without user) · 1 elsewhere in the journal (on line 2; raw: true shows it)",
			`line 3 · user message · ${at(1)}`,
			"Add a Cart Cache, please",
			`search it: session_read {"session":"${short("01a0aaaa")}","find":"cart cache","user":true}`,
		]);
	});

	test("shows the first hidden match of a session with no shown one, and several phrases", async () => {
		everywhere("01a0aaaa", 1);
		const lines = await sessions.read({ find: ["src/cart.ts", "absent"], after: 2 });
		expect(lines).toEqual([
			`"src/cart.ts" or "absent" is in 1 of 1 session in ${sessions.folder}, newest first ${SKIPPED}:`,
			"",
			`- ${short("01a0aaaa")} · ${started(1)} · The cart cache · first prompt: Add a Cart Cache, please`,
			"0 matches · +1 in tool calls or results (tools: true)",
			`line 6 · tool result (bash) · ${at(4)} · matches "src/cart.ts"`,
			"src/cart.ts: // cart cache here",
			`search it: session_read {"session":"${short("01a0aaaa")}","find":["src/cart.ts","absent"],"after":2}`,
		]);
	});

	test(`shows at most ${SEARCH_LIMIT} sessions and counts the older ones`, async () => {
		const total = SEARCH_LIMIT + 3;
		for (let i = 0; i < total; i++) said(`01a0${String(i).padStart(4, "0")}`, i, `redis ${i}`);
		const lines = await sessions.read({ find: "redis" });
		expect(lines[0]).toBe(
			`"redis" is in ${total} of the ${total} sessions in ${sessions.folder}, newest first ${SKIPPED}:`,
		);
		const listed = lines.filter(line => line.startsWith("- "));
		expect(listed).toHaveLength(SEARCH_LIMIT);
		expect(listed[0]).toStartWith(`- ${short(`01a0${String(total - 1).padStart(4, "0")}`)} `);
		expect(lines.at(-1)).toBe("3 older sessions hold it too, not shown.");
	});
});

describe("session_read find without a session, where the project isn't known", () => {
	const home = fs.mkdtempSync(path.join(os.tmpdir(), "sessions-search-all-"));
	afterEach(() => fs.rmSync(home, { recursive: true, force: true }));
	const roots = rootsOf(home, {});

	test(`searches only the newest ${ALL_LIMIT} sessions of every agent, and says so`, async () => {
		for (let i = 0; i <= ALL_LIMIT; i++) {
			const file = `${roots.omp}/-p/2026-10-12T09-00-00-000Z_01a0${String(i).padStart(4, "0")}-0000-7000-8000-000000000000.jsonl`;
			fs.mkdirSync(path.dirname(file), { recursive: true });
			fs.writeFileSync(file, `${JSON.stringify(message(1, "user", i === 0 ? "redis, the oldest" : "chat"))}\n`);
			fs.utimesSync(file, new Date(Date.UTC(2026, 9, 12, 10, 0, i)), new Date(Date.UTC(2026, 9, 12, 10, 0, i)));
		}
		const { text } = await readSession(bunIo(), { find: "redis" }, { roots: [], list: { kind: "all", roots }, home });
		expect(text.text).toBe(
			`"redis" is in none of the newest ${ALL_LIMIT} of ${ALL_LIMIT + 1} sessions of every agent ${SKIPPED}.`,
		);
	});
});

/** An omp session that read another one for "zebra": the phrase is in session_read's intent, arguments and result; `text`, the agent's own words in the same message. */
function readZebra(prefix: string, minute: number, text?: string): void {
	sessions.write(
		prefix,
		[
			{ type: "session", timestamp: at(0) },
			message(1, "user", "look up the earlier session"),
			message(2, "assistant", [
				...(text === undefined ? [] : [{ type: "text", text }]),
				{
					type: "toolCall",
					id: "s1",
					name: "session_read",
					intent: "Finding zebra notes",
					arguments: { find: "zebra" },
				},
			]),
			{
				type: "custom",
				customType: "tool_execution_start",
				timestamp: at(2),
				data: { toolCallId: "s1", toolName: "session_read", intent: "Finding zebra notes" },
			},
			message(3, "toolResult", [{ type: "text", text: "line 4 · user message\nzebra stripes" }], {
				toolCallId: "s1",
				toolName: "session_read",
				details: { output: "find", matches: [{ snippet: "zebra stripes" }] },
			}),
			message(4, "assistant", [{ type: "text", text: "Done." }]),
		],
		stamp(minute),
	);
}

/** The same in Claude Code's journal (an MCP tool) and Codex's (an MCP call event). */
function readZebraElsewhere(): void {
	const claude = { sessionId: "0b1b0000-1111-4222-8333-444455556666", timestamp: at(1) };
	sessions.write(
		"01a0dddd",
		[
			{ ...claude, type: "user", message: { role: "user", content: "look it up" } },
			{
				...claude,
				type: "assistant",
				message: {
					role: "assistant",
					content: [
						{
							type: "tool_use",
							id: "tu1",
							name: "mcp__piebird-sessions__session_read",
							input: { find: "zebra" },
						},
					],
				},
			},
			{
				...claude,
				type: "user",
				message: { role: "user", content: [{ type: "tool_result", tool_use_id: "tu1", content: "zebra stripes" }] },
			},
		],
		stamp(4),
	);
	const invocation = { server: "piebird-sessions", tool: "session_read", arguments: { find: "zebra" } };
	sessions.write(
		"01a0eeee",
		[
			{ type: "session_meta", timestamp: at(0), payload: { id: "019f", cwd: "/w" } },
			{ type: "event_msg", timestamp: at(1), payload: { type: "user_message", message: "look it up" } },
			{
				type: "event_msg",
				timestamp: at(2),
				payload: {
					type: "mcp_tool_call_end",
					call_id: "m1",
					invocation,
					result: { Ok: { content: [{ type: "text", text: "zebra stripes" }] } },
				},
			},
		],
		stamp(5),
	);
}

describe("session_read find leaves out session_read's own calls and results", () => {
	test("a session that only read another one for the phrase doesn't match it, in any agent's journal", async () => {
		readZebra("01a0aaaa", 1);
		readZebraElsewhere();
		for (const prefix of ["01a0aaaa", "01a0dddd", "01a0eeee"])
			for (const flags of [{}, { tools: true }, { raw: true }])
				expect((await sessions.read({ session: prefix, find: "zebra", ...flags })).slice(1)).toEqual(["0 matches"]);
		expect(await sessions.read({ find: "zebra" })).toEqual([
			`"zebra" is in none of the 3 sessions in ${sessions.folder} ${SKIPPED}.`,
		]);
		// Pages still show them, under each agent's name for the tool.
		const shown = {
			"01a0aaaa": "session_read",
			"01a0dddd": "mcp__piebird-sessions__session_read",
			"01a0eeee": "piebird-sessions/session_read",
		};
		for (const [prefix, name] of Object.entries(shown)) {
			const page = await sessions.read({ session: prefix, after: 5, tools: true });
			expect(page).toContain(`[tool call] ${name} {"find":"zebra"}`);
			expect(page.some(line => line.includes("zebra stripes"))).toBe(true);
		}
	});

	test("the agent's own text in the same message still matches", async () => {
		readZebra("01a0aaaa", 1);
		readZebra("01a0bbbb", 2, "Let me find the zebra notes.");
		expect((await sessions.read({ session: "01a0bbbb", find: "zebra", tools: true })).slice(1, -1)).toEqual([
			`line 3 · assistant · ${at(2)}`,
			"Let me find the zebra notes.",
			"1 match",
		]);
		const across = await sessions.read({ find: "zebra" });
		expect(across[0]).toBe(`"zebra" is in 1 of the 2 sessions in ${sessions.folder}, newest first ${SKIPPED}:`);
		expect(across.filter(line => line.startsWith("- "))).toHaveLength(1);
		expect(across[2]).toStartWith(`- ${short("01a0bbbb")} `);
	});
});

describe("session_read find without a session counts only sessions that match", () => {
	test("past the sessions shown, one whose raw text holds the phrase but matches nothing isn't counted", async () => {
		for (let i = 0; i < 3; i++) readZebra(`01a0f00${i}`, i);
		for (let i = 0; i <= SEARCH_LIMIT; i++) said(`01a1${String(i).padStart(4, "0")}`, 10 + i, `zebra ${i}`);
		const { text, data } = await sessions.result({ find: "zebra" });
		const lines = text.text.split("\n");
		expect(lines[0]).toBe(
			`"zebra" is in ${SEARCH_LIMIT + 1} of the ${SEARCH_LIMIT + 4} sessions in ${sessions.folder}, newest first ${SKIPPED}:`,
		);
		expect(lines.at(-1)).toBe("1 older session holds it too, not shown.");
		expect(data).toMatchObject({ output: "search", searched: SEARCH_LIMIT + 4, more: 1 });
	});
});

describe("session_read find with raw", () => {
	test(`shows the raw lines that fit in ${WINDOWS_CAP} characters, at least one, with the call to go on`, async () => {
		const journal = sessions.write("01a0bbbb", [
			{ type: "session", timestamp: at(0) },
			...Array.from({ length: 10 }, (_, i) => message(1, "user", `target ${i} ${"x".repeat(3000)}`)),
		]);
		const lines = await sessions.read({ session: "01a0bbbb", find: "target", raw: true });
		const shown = lines.filter(line => line.startsWith("{"));
		expect(shown).toEqual(journal.slice(1, 1 + shown.length));
		expect(shown.length).toBeGreaterThan(1);
		expect(shown.join("\n").length).toBeLessThanOrEqual(WINDOWS_CAP);
		expect(lines.slice(-2)).toEqual([
			`10 matches, the first ${shown.length} shown`,
			`more: session_read {"session":"01a0bbbb","line":${shown.length + 2},"find":"target","raw":true} · read one: session_read {"session":"01a0bbbb","line":2,"raw":true}`,
		]);
		const next = await sessions.read({ session: "01a0bbbb", find: "target", raw: true, line: shown.length + 2 });
		expect(next.find(line => line.startsWith("{"))).toBe(journal[shown.length + 1]);

		sessions.write("01a0cccc", [
			{ type: "session", timestamp: at(0) },
			message(1, "user", `target ${"y".repeat(WINDOWS_CAP * 2)}`),
		]);
		const huge = await sessions.read({ session: "01a0cccc", find: "target", raw: true });
		expect(huge.filter(line => line.startsWith("{"))).toHaveLength(1);
	});
});
