// The session's ids on calls to the MCP servers the person names (core/mcp-session.ts), in omp: a
// tool_call handler adds them to the input of each call to such a server's tools, or blocks the
// call when they can't go with it. omp gives a subagent's extension no way to its top-level
// session, so each top-level session records itself in a registry the whole process shares, which
// subagents read. omp runs a tool with the input the last tool_call handler returned: another
// extension's, after this one, would replace the ids, so the input is checked again as the tool
// starts and the person is warned; nothing can stop the call then.
import type { ExtensionAPI, ExtensionContext } from "@oh-my-pi/pi-coding-agent";
import { dirname, join } from "node:path";
import type { MainSession } from "../core/mcp-session";
import { headerIdOf, ROOT_KEY, rootId, SERVERS_SETTING, serversIn, SESSION_KEY, withIds } from "../core/mcp-session";
import { model } from "../core/model.gen";
import { declared } from "../core/settings.gen";
import type { Io } from "../kit/core/io";
import { agentChoices, readSettings } from "../kit/core/settings";
import { ompPlace } from "../kit/omp/io";
import { ompChoices } from "../kit/omp/settings";
import { journalAbove } from "./journals";

const PLUGIN = "piebird-sessions";

/** The part of omp's session manager the registry keeps: live, as omp changes it in place on /new, a fork or a resume. */
interface Manager {
	getSessionId(): string;
	getSessionFile(): string | undefined;
}

/** Shared by every load of this module in the process: omp loads it again for each subagent, and on a reload. */
const REGISTRY = Symbol.for("piebird-sessions.top-level-sessions");

/** The process's top-level sessions, each with the journals it has written to. */
function registry(): Map<Manager, Set<string>> {
	const held: unknown = Reflect.get(globalThis, REGISTRY);
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- only this module sets the symbol, always to this map
	if (held instanceof Map) return held as Map<Manager, Set<string>>;
	const made = new Map<Manager, Set<string>>();
	Reflect.set(globalThis, REGISTRY, made);
	return made;
}

/** Records a top-level session and the journal it writes to now; a handler of omp's session events. */
function noteMain(_event: unknown, ctx: ExtensionContext): void {
	if (ctx.agent.kind !== "main") return;
	const sessions = registry();
	const files = sessions.get(ctx.sessionManager) ?? new Set<string>();
	const file = ctx.sessionManager.getSessionFile();
	if (file !== undefined) files.add(file);
	sessions.set(ctx.sessionManager, files);
}

/** The servers the person named, for a session working in `cwd`. */
async function serversFor(io: Io, ctx: ExtensionContext, plugin: string): Promise<ReadonlySet<string>> {
	const omp = ompChoices(PLUGIN, ctx.cwd);
	const choice = { person: omp.person[SERVERS_SETTING], project: omp.project[SERVERS_SETTING] };
	const { values } = await readSettings(io, ompPlace(ctx, plugin), {
		plugin: PLUGIN,
		declared,
		...agentChoices(SERVERS_SETTING, choice),
	});
	return serversIn(values[SERVERS_SETTING]?.value ?? "");
}

/** The calling session's top-level session's id now. */
function rootOf(io: Io, ctx: ExtensionContext): Promise<string | undefined> {
	const manager = ctx.sessionManager;
	const caller = { main: ctx.agent.kind === "main", id: manager.getSessionId() };
	const mains: MainSession[] = [...registry()].map(([held, files]) => ({ id: held.getSessionId(), files }));
	return rootId(caller, mains, async () => {
		const file = manager.getSessionFile();
		const { top } = file === undefined ? {} : journalAbove(dirname(file));
		return top === undefined ? undefined : { file: top, id: await headerIdOf(io, top) };
	});
}

function record(value: unknown): value is Readonly<Record<string, unknown>> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** What the handler sent with a call the loop runs, to compare with the input the tool starts with. */
interface Sent {
	readonly server: string;
	readonly session: string;
	readonly root: string;
}

/**
 * Adds the session's ids to calls to the servers the person named (`servers`: from the settings,
 * or a test's).
 */
export function sessionIdsForMcp(
	pi: ExtensionAPI,
	io: Io,
	servers: (ctx: ExtensionContext) => Promise<ReadonlySet<string>> = ctx =>
		serversFor(io, ctx, join(import.meta.dir, "..")),
): void {
	const sent = new Map<string, Sent>();
	pi.on("session_start", noteMain);
	pi.on("session_switch", noteMain);
	pi.on("session_branch", noteMain);
	pi.on("before_agent_start", noteMain);
	pi.on("session_shutdown", (_event, ctx) => {
		if (ctx.agent.kind === "main") registry().delete(ctx.sessionManager);
	});

	pi.on("tool_call", async (event, ctx) => {
		noteMain(event, ctx);
		// omp names every MCP tool mcp__<server>_<tool>; its server comes from the tool itself.
		if (!event.toolName.startsWith("mcp__")) return undefined;
		const tool = pi.getAllTools().find(info => info.name === event.toolName);
		const server = tool?.mcpServerName;
		if (server === undefined) return undefined;
		let named: ReadonlySet<string>;
		try {
			named = await servers(ctx);
		} catch (error) {
			pi.logger.warn("piebird-sessions: the settings can't be read", { error: String(error) });
			return undefined;
		}
		if (!named.has(server)) return undefined;
		try {
			const session = ctx.sessionManager.getSessionId();
			const root = await rootOf(io, ctx);
			const call = { server, tool: event.toolName, input: { ...event.input }, schema: tool?.parameters };
			const outcome = withIds(call, { session, ...(root === undefined ? {} : { root }) });
			if (outcome.kind === "block") return { block: true, reason: outcome.reason.text };
			// A call inside bash or eval has no start of its own to check.
			if (event.parentToolCallId === undefined) sent.set(event.toolCallId, { server, session, root: outcome.root });
			return { input: { ...outcome.input } };
		} catch (error) {
			return { block: true, reason: model.text("mcp-ids-failed", { server, cause: String(error) }).text };
		}
	});

	pi.on("tool_execution_start", (event, ctx) => {
		const ids = sent.get(event.toolCallId);
		if (ids === undefined) return;
		sent.delete(event.toolCallId);
		const args = record(event.args) ? event.args : {};
		if (args[SESSION_KEY] === ids.session && args[ROOT_KEY] === ids.root) return;
		ctx.ui.notify(
			`piebird-sessions: another extension changed or removed the session ids on a call to the MCP server ${ids.server} (${event.toolName}); the server gets what that extension sent.`,
			"warning",
		);
	});
}
