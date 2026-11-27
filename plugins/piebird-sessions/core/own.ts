// session_read's own calls and results, which searches leave out: a session that only read
// another one would otherwise match everything it read. Pages and line views still show them.
import type { Item } from "./journal";
import { asArray, asObject, textOf } from "./json";

/**
 * Whether a tool is session_read: its own name in omp and the program, Claude Code's MCP name
 * (`mcp__piebird-sessions__session_read`), Codex's `server/tool` (formats/codex.ts).
 */
export function isSessionRead(name: string): boolean {
	return name === "session_read" || name.endsWith("__session_read") || name.endsWith("/session_read");
}

/**
 * A journal line naming session_read as its tool: a call, a result, omp's tool_execution events,
 * Codex's MCP events. A match elsewhere in such a line is in session_read's own arguments or output.
 */
const NAMES_SESSION_READ = /"(?:name|toolName|tool)"\s*:\s*"(?:[^"]*(?:__|\/))?session_read"/;

/** Whether the line names session_read as its tool. */
export function namesSessionRead(raw: string): boolean {
	return raw.includes("session_read") && NAMES_SESSION_READ.test(raw);
}

/**
 * The item as searches see it: without session_read's calls (their intent and arguments) in an
 * agent message, and undefined for session_read's result. Other items as they are.
 */
export function withoutOwnCalls(item: Item): Item | undefined {
	const message = item.entry?.type === "message" ? asObject(item.entry.message) : undefined;
	if (message === undefined) return item;
	// A result names its tool in the entry; a Claude Code or Codex line may name only the call's id.
	if (message.role === "toolResult") return isSessionRead(textOf(message.toolName)) ? undefined : item;
	if (message.role !== "assistant" || !Array.isArray(message.content) || !item.raw.includes("session_read"))
		return item;
	const content = asArray(message.content).filter(block => {
		const call = asObject(block);
		return call?.type !== "toolCall" || !isSessionRead(textOf(call.name));
	});
	return { ...item, entry: { ...item.entry, message: { ...message, content } } };
}
