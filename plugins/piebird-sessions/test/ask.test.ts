import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { at, message, Sessions } from "./fixtures";

let sessions: Sessions;

beforeEach(() => {
	sessions = new Sessions();
});

afterEach(() => sessions.cleanup());

// A long question: page parts are cut at 1,500 characters, asks never are.
const longQuestion = `Which layout? ${"Each option changes how the files are split. ".repeat(40)}Pick one.`;

const questions = [
	{
		id: "store",
		question: "Which store?",
		options: [{ label: "SQLite", description: "one file" }, { label: "Postgres" }],
	},
	{
		id: "layout",
		question: longQuestion,
		options: [{ label: "Flat" }, { label: "Nested", description: "one folder per area" }],
	},
	{
		id: "targets",
		question: "Which targets?",
		options: [{ label: "macOS" }, { label: "Linux" }, { label: "Windows" }],
		multi: true,
	},
	{ id: "later", question: "Anything else?", options: [{ label: "No" }] },
];

// What omp writes in the answer's details: one result per question.
const results = [
	{
		id: "store",
		question: "Which store?",
		options: ["SQLite", "Postgres"],
		multi: false,
		selectedOptions: ["Postgres"],
	},
	{
		id: "layout",
		question: longQuestion,
		options: ["Flat", "Nested"],
		multi: false,
		selectedOptions: [],
		customInput: "nested, but flat for tests",
	},
	{
		id: "targets",
		question: "Which targets?",
		options: ["macOS", "Linux", "Windows"],
		multi: true,
		selectedOptions: ["macOS", "Linux"],
	},
	{ id: "later", question: "Anything else?", options: ["No"], multi: false, selectedOptions: [] },
];

const askBlock = [
	"store: Which store?",
	"  - SQLite: one file",
	"  - Postgres",
	"  picked: Postgres",
	`layout: ${longQuestion}`,
	"  - Flat",
	"  - Nested: one folder per area",
	'  typed: "nested, but flat for tests"',
	"targets: Which targets?",
	"  - macOS",
	"  - Linux",
	"  - Windows",
	"  picked: macOS, Linux",
	"later: Anything else?",
	"  - No",
	"  no answer",
];

function writeAsk(answered: boolean): void {
	sessions.write("01a0eeee", [
		{ type: "session", timestamp: at(0) },
		message(1, "user", "set it up"),
		message(2, "assistant", [
			{ type: "text", text: "A few choices first." },
			{ type: "toolCall", id: "ask-1", name: "ask", arguments: { questions } },
		]),
		{ type: "custom", customType: "tool_execution_start", timestamp: at(3) },
		...(answered
			? [
					message(4, "toolResult", [{ type: "text", text: "User answers: …" }], {
						toolCallId: "ask-1",
						toolName: "ask",
						details: { results },
					}),
				]
			: []),
		message(5, "user", "thanks"),
	]);
}

describe("session_read and asks before omp 18.18.3", () => {
	test("the answer's line shows the whole ask: every question, its options and what was picked or typed", async () => {
		writeAsk(true);
		const lines = await sessions.read({ session: "01a0eeee", line: 5 });
		expect(lines.slice(1, -1)).toEqual([
			`line 5 · ask answer · ${at(4)}`,
			`answers line 3 · ask question · ${at(2)}`,
			...askBlock,
		]);
	});

	test("the question's line shows the same ask, with the line of its answer", async () => {
		writeAsk(true);
		const lines = await sessions.read({ session: "01a0eeee", line: 3 });
		expect(lines.slice(1, -1)).toEqual([
			`line 3 · ask question · ${at(2)}`,
			"A few choices first.",
			...askBlock,
			`answered on line 5 · ${at(4)}`,
		]);
	});

	test("a question never answered says so", async () => {
		writeAsk(false);
		const lines = await sessions.read({ session: "01a0eeee", line: 3 });
		expect(lines.at(-2)).toBe("no answer: the session ends before one");
		expect(lines).not.toContain("  picked: Postgres");
	});

	test("a page shows the answer's ask whole, however long", async () => {
		writeAsk(true);
		const lines = await sessions.read({ session: "01a0eeee", line: 5, before: 1 });
		const answer = lines.slice(lines.indexOf(`line 5 · ask answer · ${at(4)}`) + 1, -2);
		expect(answer).toEqual(askBlock);
		expect(lines.join("\n")).not.toContain("characters left out");
	});

	test("an answer whose call isn't in the journal takes its questions from its own results", async () => {
		sessions.write("01a0ffff", [
			{ type: "session", timestamp: at(0) },
			message(1, "toolResult", [{ type: "text", text: "User answers: …" }], {
				toolCallId: "lost",
				toolName: "ask",
				details: { results: results.slice(0, 1) },
			}),
		]);
		const lines = await sessions.read({ session: "01a0ffff", line: 2 });
		expect(lines.slice(1, -1)).toEqual([
			`line 2 · ask answer · ${at(1)}`,
			"answers: no ask call found before it",
			"store: Which store?",
			"  - SQLite",
			"  - Postgres",
			"  picked: Postgres",
		]);
	});
});

// omp 18.18.3 and later: one HTML form, answered field by field in `details.answers`.
const longContext = `Every request hits the database. ${"The product page runs four queries per view. ".repeat(40)}`;
const FORM = `<form><p>${longContext}</p><fieldset><legend>Where should the cache live?</legend>
<label><input type="radio" name="store" value="memory"> In memory</label>
<label><input type="radio" name="store" value="redis" checked> Redis</label></fieldset>
<label>Anything else? <textarea name="notes"></textarea></label></form>`;
const formBlock = [
	longContext.trim(),
	"Where should the cache live?",
	"  - In memory",
	"  - Redis (preselected)",
	"Anything else? [text]",
];
const formDetails = {
	answers: [
		{ name: "store", question: "Where should the cache live?", answer: "In memory" },
		{ name: "notes", question: "Anything else?", answer: "" },
	],
	notes: [
		{
			name: "store",
			question: "Where should the cache live?",
			option: "In memory",
			value: "memory",
			text: "one instance only",
		},
	],
};
const answerBlock = [
	"answers:",
	"  Where should the cache live? → In memory",
	'    note on "In memory": one instance only',
	"  Anything else? → no answer",
];

function writeFormAsk(answer: { text: string; details: unknown } | undefined): void {
	sessions.write("01a0dddd", [
		{ type: "session", timestamp: at(0) },
		message(1, "user", "set it up"),
		message(2, "assistant", [
			{ type: "text", text: "A few choices first." },
			{ type: "toolCall", id: "ask-1", name: "ask", arguments: { html: FORM } },
		]),
		...(answer
			? [
					message(4, "toolResult", [{ type: "text", text: answer.text }], {
						toolCallId: "ask-1",
						toolName: "ask",
						details: answer.details,
					}),
				]
			: []),
		message(5, "user", "thanks"),
	]);
}

describe("session_read and HTML-form asks", () => {
	test("the question's line shows the form as text, then each field's answer and its notes", async () => {
		writeFormAsk({ text: "User answers: …", details: formDetails });
		const lines = await sessions.read({ session: "01a0dddd", line: 3 });
		expect(lines.slice(1, -1)).toEqual([
			`line 3 · ask question · ${at(2)}`,
			"A few choices first.",
			...formBlock,
			...answerBlock,
			`answered on line 4 · ${at(4)}`,
		]);
	});

	test("a page shows the answer whole after its form, however long the form", async () => {
		writeFormAsk({ text: "User answers: …", details: formDetails });
		const lines = await sessions.read({ session: "01a0dddd", line: 4, before: 1 });
		const answer = lines.slice(lines.indexOf(`line 4 · ask answer · ${at(4)}`) + 1, -2);
		expect(answer).toEqual([...formBlock, ...answerBlock]);
		expect(lines.join("\n")).not.toContain("characters left out");
	});

	test("answers the timeout sent say so", async () => {
		writeFormAsk({ text: "User answers: …", details: { ...formDetails, timedOut: true } });
		const lines = await sessions.read({ session: "01a0dddd", line: 4 });
		expect(lines).toContain("answers, sent by the ask's timeout, not by the user:");
		expect(lines).not.toContain("answers:");
	});

	test("an ask cut short by a message shows the form and the answer's own text", async () => {
		writeFormAsk({ text: "Ask interrupted by message", details: {} });
		const lines = await sessions.read({ session: "01a0dddd", line: 4 });
		expect(lines.slice(1, -1)).toEqual([
			`line 4 · ask answer · ${at(4)}`,
			`answers line 3 · ask question · ${at(2)}`,
			...formBlock,
			"Ask interrupted by message",
		]);
	});

	test("an answer whose call isn't in the journal shows its questions and answers", async () => {
		sessions.write("01a0cccc", [
			{ type: "session", timestamp: at(0) },
			message(1, "toolResult", [{ type: "text", text: "User answers: …" }], {
				toolCallId: "lost",
				toolName: "ask",
				details: formDetails,
			}),
		]);
		const lines = await sessions.read({ session: "01a0cccc", line: 2 });
		expect(lines.slice(1, -1)).toEqual([
			`line 2 · ask answer · ${at(1)}`,
			"answers: no ask call found before it",
			...answerBlock,
		]);
	});
});
