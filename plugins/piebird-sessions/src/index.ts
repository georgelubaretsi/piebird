// The sessions plugin in omp: the session_read tool, its description pointing at omp's own archive
// for searches across sessions, and a line before the agent's prompt, shown in the chat, that
// names its own session.
import type { ExtensionAPI, ExtensionContext } from "@oh-my-pi/pi-coding-agent";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { dirname } from "node:path";
import type { ListSource } from "../core/list";
import { rootsOf } from "../core/lookup";
import { model } from "../core/model.gen";
import { operations } from "../core/operations.gen";
import { readHandler } from "../core/read";
import { isNewIn, SELF_TYPE, selfLine } from "../core/self";
import { bunIo } from "../kit/bun/io";
import { joinText } from "../kit/core/model";
import type { Operations } from "../kit/core/operations";
import { registerOperations } from "../kit/omp/tools";

/** Session folders inside session folders followed up at most, as omp does for its breadcrumbs. */
const NESTING_LIMIT = 8;

/**
 * The sessions to list from a session folder. A subagent's folder is the parent session's own
 * (beside `<folder>.jsonl`): the project's folder above it is listed, marking that session.
 */
function listSourceOf(folder: string, current: string | undefined): ListSource {
	let parent: string | undefined;
	let project = folder;
	for (let depth = 0; depth < NESTING_LIMIT && existsSync(`${project}.jsonl`); depth++) {
		parent = `${project}.jsonl`;
		project = dirname(project);
	}
	return {
		kind: "folder",
		folder: project,
		...(current === undefined ? {} : { current }),
		...(parent === undefined ? {} : { parent }),
	};
}

/**
 * The operations as omp gets them: session_read's description adds that omp's archive (eval)
 * searches omp's sessions of every project, where find searches this project's. Formatted as the
 * extension loads, so the "what the model sees" page names the message.
 */
function inOmp(ops: Operations): Operations {
	const added = model.text("read-in-omp");
	const tools = ops.tools.map(op =>
		op.id === "read"
			? { ...op, tool: { ...op.tool, description: joinText([op.tool.description, added], "paragraph") } }
			: op,
	);
	return { ...ops, byId: new Map([...ops.byId, ...tools.map(op => [op.id, op] as const)]), tools };
}

export default function sessions(pi: ExtensionAPI): void {
	const io = bunIo();
	const home = homedir();
	const { CLAUDE_CONFIG_DIR, CODEX_HOME } = process.env;
	const { omp, claude, codex } = rootsOf(home, { CLAUDE_CONFIG_DIR, CODEX_HOME });
	pi.setLabel("Sessions");

	registerOperations(pi, inOmp(operations), (ctx: ExtensionContext) => {
		// omp may keep this session's journals outside its usual folder (--session-dir, a profile).
		const folder = ctx.sessionManager.getSessionDir();
		const list = listSourceOf(folder, ctx.sessionManager.getSessionFile());
		const roots = [omp, claude, codex, ...(folder.startsWith(`${omp}/`) ? [] : [folder])];
		return { read: readHandler(io, { roots, list, home }) };
	});

	pi.on("before_agent_start", (_event, ctx) => {
		const manager = ctx.sessionManager;
		const file = manager.getSessionFile();
		if (file === undefined) return undefined;
		const subagent = ctx.agent.kind !== "main";
		// omp records a subagent's parent journal in its header; its folder is that journal's own.
		const folder = dirname(file);
		const parent =
			manager.getHeader()?.parentSession ??
			(subagent && existsSync(`${folder}.jsonl`) ? `${folder}.jsonl` : undefined);
		const at = { id: manager.getSessionId(), file, subagent, ...(parent === undefined ? {} : { parent }) };
		const line = selfLine(at, home);
		if (!isNewIn(line, manager.getBranch())) return undefined;
		return { message: { customType: SELF_TYPE, content: line.text, display: true } };
	});
}
