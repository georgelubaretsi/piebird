// The sessions plugin in omp: the session_read tool, its description pointing at omp's own archive
// for searches across sessions, and a line before the main agent's prompt, shown in the chat, that
// names its own session.
import type { ExtensionAPI, ExtensionContext } from "@oh-my-pi/pi-coding-agent";
import { homedir } from "node:os";
import { rootsOf } from "../core/lookup";
import { model } from "../core/model.gen";
import { operations } from "../core/operations.gen";
import { readHandler } from "../core/read";
import { isNewIn, SELF_TYPE, selfLine } from "../core/self";
import { bunIo } from "../kit/bun/io";
import { joinText } from "../kit/core/model";
import type { Operations } from "../kit/core/operations";
import { registerOperations } from "../kit/omp/tools";

/**
 * The operations as omp gets them: session_read's description adds that omp's archive (eval)
 * searches all of omp's sessions, where find searches one. Formatted as the extension loads, so the
 * "what the model sees" page names the message.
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
		const current = ctx.sessionManager.getSessionFile();
		const list = { kind: "folder" as const, folder, ...(current === undefined ? {} : { current }) };
		const roots = [omp, claude, codex, ...(folder.startsWith(`${omp}/`) ? [] : [folder])];
		return { read: readHandler(io, { roots, list, home }) };
	});

	pi.on("before_agent_start", (_event, ctx) => {
		const manager = ctx.sessionManager;
		const file = manager.getSessionFile();
		if (ctx.agent.kind !== "main" || file === undefined) return undefined;
		const parent = manager.getHeader()?.parentSession;
		const line = selfLine({ id: manager.getSessionId(), file, ...(parent === undefined ? {} : { parent }) }, home);
		if (!isNewIn(line, manager.getBranch())) return undefined;
		return { message: { customType: SELF_TYPE, content: line.text, display: true } };
	});
}
