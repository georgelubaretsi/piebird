// A scripted model behind omp's OpenAI-compatible chat-completions client: a Bun server on
// 127.0.0.1 that answers each streamed request from the request alone. The script rides in the
// conversation: the newest user message carrying `PLAN=<json>` lists the tool calls to make, and
// the assistant tool-call messages after it say how far the plan got. A step whose tool is `task`
// carries a nested plan, sent as the subagent's assignment, so a subagent follows its own plan the
// same way. A request with no plan left (a finished plan, a follow-up turn, a compaction summary)
// gets plain text.

/** One tool call of a plan: a tool and its arguments, or a subagent with its own plan. */
export type Move =
	| { readonly tool: string; readonly args: Readonly<Record<string, unknown>> }
	| { readonly task: Plan };
/** One answer of the model: a call, or several made together. */
export type Step = Move | { readonly together: readonly Move[] };
export type Plan = readonly Step[];

import type { JsonObject } from "./json";
import { isRecord, parseAs } from "./json";

const MARK = "PLAN=";

/** The user text that makes the model follow `plan`. */
export function planText(plan: Plan, note = "Follow the plan."): string {
	return `${note}\n${MARK}${JSON.stringify(plan)}`;
}

interface ChatMessage {
	readonly role: string;
	readonly content?: unknown;
	readonly tool_calls?: readonly unknown[];
}

interface ChatTool {
	readonly function?: { readonly name?: string; readonly parameters?: JsonObject };
}

interface ChatRequest {
	readonly messages?: readonly ChatMessage[];
	readonly tools?: readonly ChatTool[];
}

function textOf(content: unknown): string {
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	return content.map((part: unknown) => (isRecord(part) && typeof part.text === "string" ? part.text : "")).join("\n");
}

/** The plan in a user text: the JSON after the last marker, to the end of its line. */
function planIn(text: string): Plan | undefined {
	const at = text.lastIndexOf(MARK);
	if (at < 0) return undefined;
	const line = text.slice(at + MARK.length).split("\n")[0] ?? "";
	try {
		return parseAs<Plan>(line);
	} catch {
		return undefined;
	}
}

/** The next step of the newest plan in the conversation, or undefined when none is left. */
function nextStep(messages: readonly ChatMessage[]): Step | undefined {
	for (let i = messages.length - 1; i >= 0; i--) {
		const message = messages[i];
		if (message?.role !== "user") continue;
		const plan = planIn(textOf(message.content));
		if (plan === undefined) continue;
		const done = messages.slice(i + 1).filter(m => m.role === "assistant" && (m.tool_calls?.length ?? 0) > 0);
		return plan[done.length];
	}
	return undefined;
}

/** Fills the required string fields a step left out (the task tool's, an intent field), from the tool's schema. */
function withRequired(args: JsonObject, schema: JsonObject | undefined): JsonObject {
	const required: unknown[] = Array.isArray(schema?.required) ? schema.required : [];
	const properties = isRecord(schema?.properties) ? schema.properties : {};
	const out: Record<string, unknown> = { ...args };
	for (const key of required) {
		const property = typeof key === "string" && !(key in out) ? properties[key] : undefined;
		if (typeof key === "string" && isRecord(property) && property.type === "string") out[key] = "e2e";
	}
	return out;
}

/** The task tool's arguments for a nested plan, in the flat or the batch shape the request offers. */
function taskArgs(plan: Plan, schema: JsonObject | undefined): JsonObject {
	const item = { agent: "task", task: planText(plan, "Subagent assignment."), solutionSpace: "e2e" };
	const properties = isRecord(schema?.properties) ? schema.properties : {};
	if ("tasks" in properties) return { context: "e2e", tasks: [item] };
	return withRequired(item, schema);
}

/** The tool call a step makes, its arguments completed against the tools the request offers. */
function callOf(step: Move, tools: readonly ChatTool[]): { name: string; args: JsonObject } {
	const schemaOf = (name: string) => tools.find(t => t.function?.name === name)?.function?.parameters;
	if ("task" in step) return { name: "task", args: taskArgs(step.task, schemaOf("task")) };
	return { name: step.tool, args: withRequired(step.args, schemaOf(step.tool)) };
}

let calls = 0;

function chunk(delta: JsonObject, finish: string | null): string {
	const body = { id: "fake", object: "chat.completion.chunk", created: 0, model: "scripted" };
	return `data: ${JSON.stringify({ ...body, choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`;
}

const USAGE = { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 };

/** The SSE body of one answer: a tool call, or text. */
function answer(request: ChatRequest): string {
	const step = request.tools?.length ? nextStep(request.messages ?? []) : undefined;
	const usage = `data: ${JSON.stringify({ id: "fake", object: "chat.completion.chunk", created: 0, model: "scripted", choices: [], usage: USAGE })}\n\n`;
	if (step === undefined) {
		const text = "<summary>E2E summary.</summary> Done.";
		return chunk({ role: "assistant", content: text }, null) + chunk({}, "stop") + usage + "data: [DONE]\n\n";
	}
	const tool_calls = ("together" in step ? step.together : [step]).map((move, index) => {
		const { name, args } = callOf(move, request.tools ?? []);
		return { index, id: `call_${++calls}`, type: "function", function: { name, arguments: JSON.stringify(args) } };
	});
	return chunk({ role: "assistant", tool_calls }, null) + chunk({}, "tool_calls") + usage + "data: [DONE]\n\n";
}

export interface FakeModel {
	readonly baseUrl: string;
	stop(): void;
}

/** Starts the model on a free loopback port. */
export function startFakeModel(): FakeModel {
	const server = Bun.serve({
		hostname: "127.0.0.1",
		port: 0,
		async fetch(req) {
			const url = new URL(req.url);
			if (req.method !== "POST" || !url.pathname.endsWith("/chat/completions"))
				return new Response("not found", { status: 404 });
			const request = parseAs<ChatRequest>(await req.text());
			return new Response(answer(request), { headers: { "content-type": "text/event-stream" } });
		},
	});
	return { baseUrl: `http://127.0.0.1:${server.port}/v1`, stop: () => void server.stop(true) };
}
