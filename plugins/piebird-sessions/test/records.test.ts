// The records each read returns besides its text (core/records.ts): their shape, every key present,
// and calls that, passed back as they are, read on.
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { readParams } from "../core/params";
import type { ReadRecord } from "../core/records";
import { at, message, Sessions, writePages } from "./fixtures";

let sessions: Sessions;

beforeEach(() => {
	sessions = new Sessions();
});

afterEach(() => sessions.cleanup());

const keys = (record: object) => Object.keys(record).toSorted();

type Output = ReadRecord["output"];
type RecordOf<K extends Output> = Extract<ReadRecord, { output: K }>;

function isOutput<K extends Output>(record: ReadRecord, output: K): record is RecordOf<K> {
	return record.output === output;
}

/** The read's records, which are of the kind `output`. A call from a record goes back through readParams, as the handler takes it. */
async function records<K extends Output>(call: unknown, output: K): Promise<RecordOf<K>> {
	const { data } = await sessions.result(readParams(call));
	if (!isOutput(data, output)) throw new Error(`expected ${output} records, got ${data.output}`);
	return data;
}

/** A user's question, the agent's reply with a tool call it named, its result, the user again. */
function writeTools(): void {
	sessions.write("01a0eeee", [
		{ type: "session", timestamp: at(0) },
		{ type: "title", title: "Files" },
		message(1, "user", "what is here?"),
		message(2, "assistant", [
			{ type: "text", text: "Looking." },
			{ type: "toolCall", id: "c1", name: "bash", intent: "Listing files", arguments: { command: "ls" } },
			{ type: "toolCall", id: "c2", name: "read", arguments: { path: "a.txt" } },
		]),
		message(3, "toolResult", [{ type: "text", text: "a.txt" }], { toolCallId: "c1", toolName: "bash" }),
		message(4, "user", "thanks"),
	]);
}

describe("session_read records", () => {
	test("a list: each session with every key, and the read call, which reads that session", async () => {
		writePages(sessions);
		const list = await records({}, "list");
		expect(keys(list)).toEqual(["older", "output", "read", "sessions"]);
		expect(list).toMatchObject({
			output: "list",
			older: 0,
			read: { session: "01a0cccc-bbbb", user: true, after: 20 },
		});
		expect(list.sessions).toEqual([
			{
				id: "01a0cccc-bbbb",
				file: sessions.file("01a0cccc"),
				started: "2026-09-02T10:00:00.000Z",
				title: null,
				prompt: "first question",
				agent: null,
				project: null,
				current: false,
				parent: false,
			},
		]);
		const page = await records(list.read, "page");
		expect(page.output).toBe("page");
		expect(page.entries.map(e => e.kind)).toEqual(["user", "user"]);
	});

	test("a search across sessions: phrases, counts, the first match, and the call that searches the session", async () => {
		writePages(sessions);
		const search = await records({ find: "reply" }, "search");
		expect(keys(search)).toEqual(["more", "output", "phrases", "searched", "sessions"]);
		expect(search).toMatchObject({ output: "search", phrases: ["reply"], searched: 1, more: 0 });
		const [found] = search.sessions;
		expect(found).toEqual({
			id: "01a0cccc-bbbb",
			file: sessions.file("01a0cccc"),
			started: "2026-09-02T10:00:00.000Z",
			title: null,
			total: 3,
			hidden: { agent: 0, tools: 0, elsewhere: 0 },
			first: {
				line: 3,
				kind: "assistant",
				timestamp: at(2),
				snippet: "[thinking] pondering first reply",
				phrase: "reply",
			},
			lines: [
				{ line: 3, kind: "assistant" },
				{ line: 10, kind: "assistant" },
				{ line: 13, kind: "assistant" },
			],
			call: { session: "01a0cccc-bbbb", find: "reply" },
		});
		const find = await records(found.call, "find");
		expect(find.matches.map(m => m.line)).toEqual([3, 10, 13]);
	});

	test("a find: each match, the hidden counts, and the next call, which goes on from the next match", async () => {
		sessions.write("01a0bbbb", [
			{ type: "session", timestamp: at(0) },
			...Array.from({ length: 25 }, (_, i) => message(1, "user", `note ${i} target`)),
		]);
		const first = await records({ session: "01a0bbbb", find: "target" }, "find");
		expect(keys(first)).toEqual(["file", "hidden", "matches", "next", "output", "session", "total", "windows"]);
		expect(first).toMatchObject({
			output: "find",
			session: "01a0bbbb",
			file: sessions.file("01a0bbbb"),
			total: 25,
			hidden: { agent: 0, tools: 0, elsewhere: 0 },
			windows: null,
		});
		expect(first.matches[0]).toEqual({
			line: 2,
			kind: "user",
			timestamp: at(1),
			snippet: "note 0 target",
			phrase: "target",
		});
		expect(first.matches).toHaveLength(20);
		expect(first.next).toEqual({ session: "01a0bbbb", line: 22, find: "target" });
		const rest = await records(first.next, "find");
		expect(rest.matches.map(m => m.line)).toEqual([22, 23, 24, 25, 26]);
		expect(rest.next).toBeNull();
	});

	test("a find with before and after names its windows; with raw, its matches without snippets", async () => {
		writePages(sessions);
		const around = await records({ session: "01a0cccc", find: "reply", before: 1, after: 1 }, "find");
		expect(around.windows).toEqual([
			{ lines: [2, 3, 4], matches: [3] },
			{ lines: [8, 10, 11, 12, 13], matches: [10, 13] },
		]);
		expect(around.matches.map(m => [m.line, m.snippet])).toEqual([
			[3, null],
			[10, null],
			[13, null],
		]);
		const raw = await records({ session: "01a0cccc", find: "reply", raw: true }, "find");
		expect(raw.matches.map(m => [m.line, m.snippet])).toEqual([
			[3, null],
			[10, null],
			[13, null],
		]);
	});

	test("a page: each entry's kind, tools and preview, and the later call, which reads on", async () => {
		writeTools();
		const page = await records({ session: "01a0eeee", line: 3, after: 1 }, "page");
		expect(keys(page)).toEqual(["earlier", "entries", "file", "first", "last", "later", "output", "session"]);
		expect(page).toMatchObject({
			output: "page",
			session: "01a0eeee",
			file: sessions.file("01a0eeee"),
			first: 3,
			last: 4,
		});
		expect(page.entries).toEqual([
			{
				line: 3,
				kind: "user",
				timestamp: at(1),
				tools: [],
				preview: "what is here?",
			},
			{
				line: 4,
				kind: "assistant",
				timestamp: at(2),
				tools: [
					{ name: "bash", intent: "Listing files" },
					{ name: "read", intent: null },
				],
				preview: "Looking.\n[bash] Listing files\n[read]",
			},
		]);
		expect(page.earlier).toEqual({ session: "01a0eeee", line: 3, before: 1 });
		expect(page.later).toEqual({ session: "01a0eeee", line: 4, after: 1 });
		const next = await records(page.later, "page");
		expect(next.entries.map(e => [e.line, e.kind])).toEqual([
			[4, "assistant"],
			[6, "user"],
		]);
		expect(next.later).toBeNull();
		const tools = await records({ session: "01a0eeee", line: 5, before: 1, tools: true }, "page");
		expect(tools.entries.map(e => e.kind)).toEqual(["assistant", "tool-result"]);
		const title = await records({ session: "01a0eeee", line: 2, after: 1 }, "page");
		expect(title.entries[0].kind).toBe("title");
	});

	test("a line alone: its kind, tools, what it relates to, and the around call, which pages around it", async () => {
		writeTools();
		const line = await records({ session: "01a0eeee", line: 6 }, "line");
		expect(keys(line)).toEqual([
			"around",
			"file",
			"kind",
			"line",
			"output",
			"related",
			"session",
			"timestamp",
			"tools",
		]);
		expect(line).toEqual({
			output: "line",
			session: "01a0eeee",
			file: sessions.file("01a0eeee"),
			line: 6,
			kind: "user",
			timestamp: at(4),
			tools: [],
			related: { line: 4, kind: "assistant" },
			around: { session: "01a0eeee", line: 6, before: 5, after: 5 },
		});
		const page = await records(line.around, "page");
		expect(page.entries.map(e => e.line)).toEqual([3, 4, 6]);
		const agent = await records({ session: "01a0eeee", line: 4 }, "line");
		expect(agent).toMatchObject({
			kind: "assistant",
			related: null,
			tools: [
				{ name: "bash", intent: "Listing files" },
				{ name: "read", intent: null },
			],
		});
	});

	test("an ask names its answer, and the answer its ask", async () => {
		const questions = [{ id: "go", question: "Go?", options: [{ label: "Yes" }] }];
		sessions.write("01a0aaaa", [
			{ type: "session", timestamp: at(0) },
			message(1, "assistant", [{ type: "toolCall", id: "ask-1", name: "ask", arguments: { questions } }]),
			message(2, "toolResult", [{ type: "text", text: "go: Yes" }], { toolCallId: "ask-1", toolName: "ask" }),
		]);
		const ask = await records({ session: "01a0aaaa", line: 2 }, "line");
		expect(ask).toMatchObject({ kind: "ask", related: { line: 3, kind: "ask-answer" }, tools: [] });
		const answer = await records({ session: "01a0aaaa", line: 3 }, "line");
		expect(answer).toMatchObject({ kind: "ask-answer", related: { line: 2, kind: "ask" } });
	});

	test("records stay small: a capped page and a long list hold pointers and short previews", async () => {
		const texts = Array.from({ length: 200 }, (_, i) => `message ${i} ${"x".repeat(i % 2 === 0 ? 1400 : 10)}`);
		sessions.write("01a0dddd", [{ type: "session", timestamp: at(0) }, ...texts.map(t => message(1, "user", t))]);
		for (let i = 0; i < 25; i++)
			sessions.write(
				`01a1${String(i).padStart(4, "0")}`,
				[message(1, "user", "p".repeat(300))],
				`2026-09-02T11-${String(i).padStart(2, "0")}-00-000Z`,
			);
		for (const params of [
			{ session: "01a0dddd", after: 200 },
			{},
			{ find: "message" },
			{ session: "01a0dddd", find: "message" },
		])
			expect(JSON.stringify((await sessions.result(params)).data).length).toBeLessThan(12000);
	});
});
