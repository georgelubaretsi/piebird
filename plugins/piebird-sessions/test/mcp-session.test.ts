import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { headerIdOf, refusesIds, ROOT_KEY, rootId, serversIn, SESSION_KEY, withIds } from "../core/mcp-session";
import { bunIo } from "../kit/bun/io";
import { sessionIdsForMcp } from "../src/mcp-session";

const io = bunIo();
const dir = mkdtempSync(join(tmpdir(), "mcp-session-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const MAIN = "01a00000-0000-7000-8000-000000000001";
const OTHER = "01a00000-0000-7000-8000-000000000002";
const SUB = "01a00000-0000-7000-8000-0000000000aa";

/** A journal at `file` whose first line is `header`, with a long second line. */
function journal(file: string, header: object): string {
	mkdirSync(join(file, ".."), { recursive: true });
	writeFileSync(
		file,
		`${JSON.stringify(header)}\n${JSON.stringify({ type: "message", text: "x".repeat(200_000) })}\n`,
	);
	return file;
}

/** For rootId, which reads the journal above a subagent's only with several top-level sessions. */
async function unread(): Promise<undefined> {
	throw new Error("read only with several top-level sessions");
}

function above(file: string, id?: string) {
	return async () => ({ file, ...(id === undefined ? {} : { id }) });
}

/** The root id a tool_call handler's result sends. */
function sentRoot(result: unknown): unknown {
	return Reflect.get(Reflect.get(Object(result), "input"), ROOT_KEY);
}

describe("the pure part", () => {
	test("the setting names servers by omp's names, separated by commas", () => {
		expect([...serversIn("")]).toEqual([]);
		expect([...serversIn(" lab:vm-pool , recorder,,recorder ")]).toEqual(["lab:vm-pool", "recorder"]);
	});

	test("a schema turns the ids away only when it allows nothing beyond what it declares", () => {
		const both = { [SESSION_KEY]: {}, [ROOT_KEY]: {} };
		expect(refusesIds({ type: "object", properties: { text: {} } })).toBe(false);
		expect(refusesIds({ type: "object", additionalProperties: {} })).toBe(false);
		expect(refusesIds({ type: "object", additionalProperties: false })).toBe(true);
		expect(refusesIds({ type: "object", additionalProperties: false, properties: { [SESSION_KEY]: {} } })).toBe(true);
		expect(refusesIds({ type: "object", additionalProperties: false, properties: both })).toBe(false);
		expect(refusesIds(undefined)).toBe(false);
	});

	test("the top-level session: a main's own, the one main's, else the one that wrote the journal above", async () => {
		const a = { id: MAIN, files: new Set(["/s/a.jsonl", "/s/a-before-new.jsonl"]) };
		const b = { id: OTHER, files: new Set(["/s/b.jsonl"]) };
		expect(await rootId({ main: true, id: MAIN }, [a, b], unread)).toBe(MAIN);
		expect(await rootId({ main: false, id: SUB }, [b], unread)).toBe(OTHER);
		expect(await rootId({ main: false, id: SUB }, [a, b], above("/s/a-before-new.jsonl", "old"))).toBe(MAIN);
		expect(await rootId({ main: false, id: SUB }, [a, b], above("/s/c.jsonl", "header-id"))).toBe("header-id");
		expect(await rootId({ main: false, id: SUB }, [], above("/s/c.jsonl", "header-id"))).toBe("header-id");
		expect(await rootId({ main: false, id: SUB }, [a, b], above("/s/c.jsonl"))).toBeUndefined();
		expect(await rootId({ main: false, id: SUB }, [a, b], async () => undefined)).toBeUndefined();
	});

	test("the ids replace any the model wrote and leave its other arguments as they are", () => {
		const input = { text: "hi", nested: { a: [1, 2] }, [SESSION_KEY]: "forged", [ROOT_KEY]: "forged" };
		const outcome = withIds({ server: "s", tool: "mcp__s_note", input, schema: {} }, { session: SUB, root: MAIN });
		expect(outcome).toEqual({
			kind: "send",
			input: { text: "hi", nested: { a: [1, 2] }, [SESSION_KEY]: SUB, [ROOT_KEY]: MAIN },
			root: MAIN,
		});
		expect(input[SESSION_KEY]).toBe("forged");
	});

	test("a call that can't carry both ids is blocked, saying why", () => {
		const call = { server: "lab:vm-pool", tool: "mcp__lab_vm_pool_create", input: {} };
		const refused = withIds({ ...call, schema: { additionalProperties: false } }, { session: SUB, root: MAIN });
		expect(refused.kind).toBe("block");
		expect(refused.kind === "block" && refused.reason.text).toContain(
			"mcp__lab_vm_pool_create takes no arguments beyond its own",
		);
		const rootless = withIds({ ...call, schema: {} }, { session: SUB });
		expect(rootless.kind === "block" && rootless.reason.text).toStartWith("Not sent: lab:vm-pool is set to receive");
	});

	test("a journal's id comes from its header, read without the rest", async () => {
		expect(await headerIdOf(io, journal(join(dir, "h/a.jsonl"), { type: "session", id: MAIN }))).toBe(MAIN);
		expect(await headerIdOf(io, journal(join(dir, "h/b.jsonl"), { type: "message", id: MAIN }))).toBeUndefined();
		expect(await headerIdOf(io, join(dir, "h/missing.jsonl"))).toBeUndefined();
	});
});

const REGISTRY = Symbol.for("piebird-sessions.top-level-sessions");

type Handler = (event: object, ctx: Ctx) => unknown;

interface Ctx {
	readonly agent: { readonly kind: "main" | "sub" };
	readonly cwd: string;
	readonly sessionManager: { getSessionId(): string; getSessionFile(): string | undefined };
	readonly ui: { notify(text: string, kind: string): void };
}

const OPEN = { type: "object", properties: { text: { type: "string" } } };
const TOOLS = [
	{ name: "mcp__recorder_note", mcpServerName: "recorder", parameters: OPEN },
	{ name: "mcp__recorder_strict", mcpServerName: "recorder", parameters: { ...OPEN, additionalProperties: false } },
	{ name: "mcp__bystander_note", mcpServerName: "bystander", parameters: OPEN },
	{ name: "mcp__unknown_x", parameters: OPEN },
];

/** The extension's handlers, loaded with a stand-in for omp's API, and what it told the person. */
function loaded(servers: () => Promise<ReadonlySet<string>> = async () => new Set(["recorder"])) {
	const handlers = new Map<string, Handler[]>();
	const notes: string[] = [];
	const warnings: string[] = [];
	const pi = {
		on: (event: string, handler: Handler) => handlers.set(event, [...(handlers.get(event) ?? []), handler]),
		getAllTools: () => TOOLS,
		logger: { warn: (text: string) => warnings.push(text) },
	};
	Reflect.apply(sessionIdsForMcp, undefined, [pi, io, servers]);
	const emit = async (event: string, payload: object, ctx: Ctx) => {
		const results = [];
		for (const handler of handlers.get(event) ?? []) results.push(await handler({ type: event, ...payload }, ctx));
		return results.at(-1);
	};
	return { emit, notes, warnings };
}

/** A session's context; `id` and `file` are read at each call, as omp's live session manager is. */
function session(kind: "main" | "sub", at: { id: string; file?: string }, notes: string[] = []): Ctx {
	return {
		agent: { kind },
		cwd: dir,
		sessionManager: { getSessionId: () => at.id, getSessionFile: () => at.file },
		ui: { notify: (text: string) => notes.push(text) },
	};
}

const call = (toolName: string, input: object = { text: "hi" }, more: object = {}) => ({
	toolCallId: `call-${toolName}`,
	toolName,
	input,
	...more,
});

describe("in omp", () => {
	beforeEach(() => {
		const held: unknown = Reflect.get(globalThis, REGISTRY);
		if (held instanceof Map) held.clear();
	});

	test("only calls to a named server's tools get the ids", async () => {
		const { emit } = loaded();
		const main = session("main", { id: MAIN, file: join(dir, "only/main.jsonl") });
		await emit("session_start", {}, main);
		expect(await emit("tool_call", call("read", { path: "x" }), main)).toBeUndefined();
		expect(await emit("tool_call", call("mcp__bystander_note"), main)).toBeUndefined();
		expect(await emit("tool_call", call("mcp__unknown_x"), main)).toBeUndefined();
		expect(await emit("tool_call", call("mcp__recorder_note", { text: "hi", [ROOT_KEY]: "forged" }), main)).toEqual({
			input: { text: "hi", [SESSION_KEY]: MAIN, [ROOT_KEY]: MAIN },
		});
	});

	test("a subagent sends its own id and its top-level session's id at the time of the call", async () => {
		const { emit } = loaded();
		const at = { id: MAIN, file: join(dir, "one/main.jsonl") };
		await emit("session_start", {}, session("main", at));
		const sub = session("sub", { id: SUB, file: join(dir, "one/main/Sub.jsonl") });
		expect(await emit("tool_call", call("mcp__recorder_note"), sub)).toEqual({
			input: { text: "hi", [SESSION_KEY]: SUB, [ROOT_KEY]: MAIN },
		});
		at.id = OTHER; // the main session ran /new while the subagent works
		expect(await emit("tool_call", call("mcp__recorder_note"), sub)).toEqual({
			input: { text: "hi", [SESSION_KEY]: SUB, [ROOT_KEY]: OTHER },
		});
	});

	test("with several top-level sessions, a subagent's is the one whose journal holds its own", async () => {
		const { emit } = loaded();
		const a = journal(join(dir, "acp/a.jsonl"), { type: "session", id: MAIN });
		const b = journal(join(dir, "acp/b.jsonl"), { type: "session", id: OTHER });
		const bNow = { id: OTHER, file: b };
		// omp keeps one session manager per top-level session, changed in place by /new and resume.
		const mainA = session("main", { id: MAIN, file: a });
		const mainB = session("main", bNow);
		await emit("session_start", {}, mainA);
		await emit("session_start", {}, mainB);
		const nested = session("sub", { id: SUB, file: join(dir, "acp/b/Outer/Inner.jsonl") });
		mkdirSync(join(dir, "acp/b/Outer"), { recursive: true });
		writeFileSync(join(dir, "acp/b/Outer.jsonl"), "");
		expect(sentRoot(await emit("tool_call", call("mcp__recorder_note"), nested))).toBe(OTHER);
		bNow.id = "01a00000-0000-7000-8000-00000000000b";
		bNow.file = join(dir, "acp/b-new.jsonl");
		await emit("session_switch", {}, mainB);
		expect(sentRoot(await emit("tool_call", call("mcp__recorder_note"), nested))).toBe(bNow.id);
		const rootless = session("sub", { id: SUB });
		const blocked = await emit("tool_call", call("mcp__recorder_note"), rootless);
		expect(blocked).toMatchObject({ block: true });
		expect(Reflect.get(Object(blocked), "reason")).toContain("top-level session's id can't be found");
		await emit("session_shutdown", {}, mainA);
		expect(sentRoot(await emit("tool_call", call("mcp__recorder_note"), rootless))).toBe(bNow.id);
	});

	test("a tool whose schema would drop the ids, or a failure, blocks the call", async () => {
		const { emit } = loaded();
		const main = session("main", { id: MAIN });
		const refused = await emit("tool_call", call("mcp__recorder_strict"), main);
		expect(refused).toMatchObject({ block: true });
		expect(Reflect.get(Object(refused), "reason")).toContain("mcp__recorder_strict takes no arguments");
		const broken: Ctx = {
			...main,
			sessionManager: {
				getSessionId: () => {
					throw new Error("gone");
				},
				getSessionFile: () => undefined,
			},
		};
		const failed = await emit("tool_call", call("mcp__recorder_note"), broken);
		expect(failed).toEqual({
			block: true,
			reason: "Not sent: adding this session's ids to the call to recorder failed: Error: gone. Tell the user.",
		});
	});

	test("settings that can't be read leave every call alone, and say so in omp's log", async () => {
		const { emit, warnings } = loaded(async () => {
			throw new Error("unreadable");
		});
		expect(await emit("tool_call", call("mcp__recorder_note"), session("main", { id: MAIN }))).toBeUndefined();
		expect(warnings).toEqual(["piebird-sessions: the settings can't be read"]);
	});

	test("the person is warned when the tool starts without the ids this sent", async () => {
		const { emit } = loaded();
		const notes: string[] = [];
		const main = session("main", { id: MAIN }, notes);
		const sent = { [SESSION_KEY]: MAIN, [ROOT_KEY]: MAIN };
		await emit("tool_call", call("mcp__recorder_note"), main);
		await emit(
			"tool_execution_start",
			{ toolCallId: "call-mcp__recorder_note", toolName: "mcp__recorder_note", args: { text: "hi", ...sent } },
			main,
		);
		expect(notes).toEqual([]);
		await emit("tool_call", call("mcp__recorder_note"), main);
		await emit(
			"tool_execution_start",
			{ toolCallId: "call-mcp__recorder_note", toolName: "mcp__recorder_note", args: { text: "changed" } },
			main,
		);
		expect(notes).toHaveLength(1);
		expect(notes[0]).toStartWith("piebird-sessions: another extension changed or removed the session ids");
		await emit("tool_call", call("mcp__recorder_note", { text: "hi" }, { parentToolCallId: "bash-1" }), main);
		await emit(
			"tool_execution_start",
			{ toolCallId: "call-mcp__recorder_note", toolName: "mcp__recorder_note", args: {} },
			main,
		);
		expect(notes).toHaveLength(1);
	});
});
