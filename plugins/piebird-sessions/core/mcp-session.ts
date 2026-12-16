// Session ids for the MCP servers a person names in the `mcp_session_servers` setting: each call
// to such a server's tools carries the calling session's id and its top-level session's id, as
// two arguments named as omp issue #21927 proposes for `_meta`, until omp sends them itself. This
// is the pure part: which servers, the arguments, the top-level session's id, and when a call
// can't carry them. src/mcp-session.ts applies it in omp.
import type { Io } from "../kit/core/io";
import type { ModelText } from "../kit/core/model";
import { linesOf } from "./formats/journal";
import { asString, parseLine } from "./json";
import { model } from "./model.gen";

/** The setting naming the servers. */
export const SERVERS_SETTING = "mcp_session_servers";

/** The calling session's id: the agent's own, a subagent's for a subagent. */
export const SESSION_KEY = "ai.omp/sessionID";

/** The top-level session's id at the time of the call. */
export const ROOT_KEY = "ai.omp/rootSessionID";

/** The servers a setting's value names: omp's names for them, separated by commas. */
export function serversIn(setting: string): ReadonlySet<string> {
	return new Set(
		setting
			.split(",")
			.map(name => name.trim())
			.filter(name => name !== ""),
	);
}

function record(value: unknown): value is Readonly<Record<string, unknown>> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Whether a tool's input schema turns the two arguments away: it allows no arguments beyond its
 * own and doesn't declare both. omp checks a call against the schema after the handler changed it
 * and drops what the schema doesn't allow, without an error.
 */
export function refusesIds(schema: unknown): boolean {
	if (!record(schema) || schema.additionalProperties !== false) return false;
	const declared = record(schema.properties) ? schema.properties : {};
	return !(Object.hasOwn(declared, SESSION_KEY) && Object.hasOwn(declared, ROOT_KEY));
}

/** A top-level session of this process: its id now, and every journal it has written to. */
export interface MainSession {
	readonly id: string;
	readonly files: ReadonlySet<string>;
}

/** The session making a call: whether it is a top-level one, and its id. */
export interface Caller {
	readonly main: boolean;
	readonly id: string;
}

/** The topmost journal above a subagent's own, and the session id in its header, when it has one. */
export interface Top {
	readonly file: string;
	readonly id?: string;
}

/**
 * The top-level session's id now. A subagent runs in its top-level session's process: with one
 * top-level session there, it is that one's; with several (ACP), the one that wrote the topmost
 * journal above the subagent's (`top`, read only then), else that journal's own id.
 */
export async function rootId(
	caller: Caller,
	mains: readonly MainSession[],
	top: () => Promise<Top | undefined>,
): Promise<string | undefined> {
	if (caller.main) return caller.id;
	const [only, ...others] = mains;
	if (only !== undefined && others.length === 0) return only.id;
	const found = await top();
	if (found === undefined) return undefined;
	return mains.find(main => main.files.has(found.file))?.id ?? found.id;
}

/** The session id in a journal's header (its first line); undefined when it has none. */
export async function headerIdOf(io: Io, file: string): Promise<string | undefined> {
	const pieces = await io.readPieces(file);
	if (pieces === undefined) return undefined;
	for await (const raw of linesOf(pieces)) {
		const header = parseLine(raw);
		return header?.type === "session" ? asString(header.id) : undefined;
	}
	return undefined;
}

/** A call to an opted-in server's tool: its server, the tool's name as the model called it, its input and schema. */
export interface McpCall {
	readonly server: string;
	readonly tool: string;
	readonly input: Readonly<Record<string, unknown>>;
	readonly schema: unknown;
}

/** What becomes of the call: sent with the ids, which replace any the model wrote, or blocked. */
export type Outcome =
	| { readonly kind: "send"; readonly input: Readonly<Record<string, unknown>>; readonly root: string }
	| { readonly kind: "block"; readonly reason: ModelText };

/** The call with both ids, or blocked when they can't go with it. */
export function withIds(call: McpCall, ids: { readonly session: string; readonly root?: string }): Outcome {
	const { server, tool } = call;
	if (refusesIds(call.schema)) return { kind: "block", reason: model.text("mcp-ids-refused", { server, tool }) };
	if (ids.root === undefined) return { kind: "block", reason: model.text("mcp-ids-no-root", { server }) };
	const input = { ...call.input, [SESSION_KEY]: ids.session, [ROOT_KEY]: ids.root };
	return { kind: "send", input, root: ids.root };
}
