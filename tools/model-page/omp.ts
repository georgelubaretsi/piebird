// omp's side of a scripted session: the plugin's extension loaded with a stand-in for omp's
// extension API; what it registers, what it adds before the agent's first turn, its tools'
// answers, and what its tool_call handlers make of a call to another MCP server's tool.
import { dirname } from "node:path";
import { describedTool } from "./tools";
import type { Scenario, Seen, Setup, Step } from "./types";

interface OmpTool {
	readonly name: string;
	readonly description: string;
	readonly parameters: unknown;
	readonly loadMode?: string;
	execute(
		id: string,
		params: unknown,
		signal: undefined,
		onUpdate: undefined,
		ctx: unknown,
	): Promise<{ content: readonly { type: string; text?: string }[]; isError?: boolean }>;
}

type BeforeStart = (
	event: { systemPrompt: string[]; prompt: string },
	ctx: unknown,
) => Promise<{ message?: { content?: unknown }; systemPrompt?: string[] } | undefined> | undefined;

/** omp's extension context for the scenario's session, as the shells read it. */
function contextOf(setup: Setup) {
	return {
		cwd: setup.project,
		hasUI: false,
		agent: { kind: "main" },
		ui: { notify: () => undefined },
		sessionManager: {
			getSessionDir: () => dirname(setup.sessions.omp.file),
			getSessionFile: () => setup.sessions.omp.file,
			getSessionId: () => setup.sessions.omp.id,
			getHeader: () => ({}),
			getBranch: () => [],
		},
	};
}

type SessionStart = (event: object, ctx: unknown) => unknown;

/** What a tool_call handler may answer: block the call, or the input it runs with instead. */
interface ToolCallResult {
	readonly block?: boolean;
	readonly reason?: string;
	readonly input?: Readonly<Record<string, unknown>>;
}

type ToolCall = (
	event: { type: "tool_call"; toolCallId: string; toolName: string; input: Record<string, unknown> },
	ctx: unknown,
) => Promise<ToolCallResult | undefined> | ToolCallResult | undefined;

/** A tool omp knows of, as getAllTools lists it: an MCP server's. */
interface ToolInfo {
	readonly name: string;
	readonly mcpServerName: string;
	readonly parameters: unknown;
}

interface Loaded {
	readonly tools: Map<string, OmpTool>;
	readonly sessionStarts: SessionStart[];
	readonly starts: BeforeStart[];
	readonly toolCalls: ToolCall[];
	/** The MCP tool the step being run calls. */
	readonly mcpTools: ToolInfo[];
}

/** The extension loaded: the tools it registers and its session_start, before_agent_start and tool_call handlers. */
function load(extension: (pi: never, setup: Setup) => void, setup: Setup): Loaded {
	const loaded: Loaded = { tools: new Map(), sessionStarts: [], starts: [], toolCalls: [], mcpTools: [] };
	let active = ["read", "write", "web_search"];
	const pi = {
		setLabel: () => undefined,
		registerTool: (tool: OmpTool) => void loaded.tools.set(tool.name, tool),
		on: (event: string, handler: BeforeStart & SessionStart & ToolCall) => {
			if (event === "before_agent_start") loaded.starts.push(handler);
			if (event === "session_start") loaded.sessionStarts.push(handler);
			if (event === "tool_call") loaded.toolCalls.push(handler);
		},
		getActiveTools: () => [...active],
		setActiveTools: async (names: string[]) => {
			active = [...names];
		},
		getAllTools: () => [...loaded.mcpTools],
		logger: { warn: () => undefined },
	};
	// The extension's parameter is omp's ExtensionAPI; this stand-in has the part the shells use.
	Reflect.apply(extension, undefined, [pi, setup]);
	return loaded;
}

/** `loadIds`: the messages the extension formatted as it loaded, which a tool's description may add. */
async function start(loaded: Loaded, scenario: Scenario, ctx: unknown, loadIds: readonly string[]): Promise<Seen[]> {
	for (const handler of loaded.sessionStarts) await handler({ type: "session_start" }, ctx);
	const seen: Seen[] = [...loaded.tools.values()].map(tool =>
		describedTool(
			{ name: tool.name, plain: tool.name, description: tool.description, schema: tool.parameters },
			scenario.operations,
			tool.loadMode === "essential" ? "always" : "on search",
			loadIds,
		),
	);
	for (const handler of loaded.starts) {
		const { value, ids } = await scenario.traceMessages(async () => handler({ systemPrompt: [], prompt: "" }, ctx));
		const content = value?.message?.content;
		if (typeof content === "string")
			seen.push({ kind: "text", label: "a message in the chat before the turn", text: content, ids });
		for (const added of value?.systemPrompt ?? [])
			seen.push({ kind: "text", label: "added to the system prompt", text: added, ids });
	}
	return seen;
}

async function call(
	tool: OmpTool | undefined,
	step: Step & { kind: "call" },
	scenario: Scenario,
	ctx: unknown,
): Promise<Seen[]> {
	if (tool === undefined) throw new Error(`omp: the extension registers no tool ${step.tool}`);
	const { value, ids } = await scenario.traceMessages(() =>
		tool.execute("call-1", step.input, undefined, undefined, ctx),
	);
	const text = value.content.map(part => part.text ?? "").join("\n");
	return [{ kind: "text", label: value.isError === true ? "a tool error" : "the tool's result", text, ids }];
}

/**
 * A call of another MCP server's tool: what the extension's tool_call handlers make of it, the
 * last input one returns winning, as in omp.
 */
async function mcp(loaded: Loaded, step: Step & { kind: "mcp" }, scenario: Scenario, ctx: unknown): Promise<Seen[]> {
	loaded.mcpTools.splice(0, loaded.mcpTools.length, {
		name: step.tool,
		mcpServerName: step.server,
		parameters: step.schema,
	});
	const event = { type: "tool_call" as const, toolCallId: "call-1", toolName: step.tool, input: { ...step.input } };
	const { value, ids } = await scenario.traceMessages(async () => {
		let answer: ToolCallResult | undefined;
		for (const handler of loaded.toolCalls) {
			const result = await handler(event, ctx);
			if (result?.block === true) return result;
			if (result?.input !== undefined) answer = result;
		}
		return answer;
	});
	if (value?.block === true) return [{ kind: "text", label: "a tool error", text: value.reason ?? "", ids }];
	if (value?.input === undefined) return [];
	const label = "the call's arguments, as the conversation keeps them";
	return [{ kind: "text", label, text: JSON.stringify(value.input), ids }];
}

/** What omp gives the model at each step. */
export async function recordOmp(
	extension: (pi: never, setup: Setup) => void,
	scenario: Scenario,
	setup: Setup,
): Promise<Seen[][]> {
	const { value: loaded, ids: loadIds } = await scenario.traceMessages(async () => load(extension, setup));
	const ctx = contextOf(setup);
	const out: Seen[][] = [];
	for (const step of scenario.steps) {
		out.push(
			step.kind === "start"
				? await start(loaded, scenario, ctx, loadIds)
				: step.kind === "call"
					? await call(loaded.tools.get(step.tool), step, scenario, ctx)
					: await mcp(loaded, step, scenario, ctx),
		);
	}
	return out;
}
