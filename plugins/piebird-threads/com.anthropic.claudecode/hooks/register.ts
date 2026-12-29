// piebird-threads's Claude Code part, a mod: the threads_list and threads_show tools
// (core/tools.ts), and a block in the conversation's context holding the plugin's rule
// (rules/piebird-threads.md, which points the agent to the threads skill) and the card on the
// project's threads (core/update.ts). Claude Code computes the block at the start of a
// conversation and again after compaction or /clear.
import type { EngineInterface, Register } from "claude-code";
import type { Io, Place } from "../../kit/core/io";
import { contextBlock } from "../../kit/claude/context";
import { FS_READ_LIMIT, printerOf, stdoutPieces } from "../../kit/claude/pieces";
import { dispatch, toolArguments, toolNames, toolSpecs } from "../../kit/claude/tools";
import { joinText } from "../../kit/core/model";
import { PLUGIN } from "../../core/folder";
import { operations } from "../../core/operations.gen";
import { threadsHandlers } from "../../core/tools";
import { ruleText, threadsUpdate } from "../../core/update";

/** Core's file reads, folder listings and program runs, made of this session's `$`. */
function ioOf($: EngineInterface): Io {
	return {
		async readText(path) {
			try {
				return await $.fs.read(path);
			} catch (error) {
				// $.fs.read rejects a missing file as it does any other failure ("… failed: ENOENT").
				if (!(await $.fs.exists(path))) return undefined;
				throw error;
			}
		},
		async readPieces(path) {
			if (!(await $.fs.exists(path))) return undefined;
			// Nothing is read or spawned until the first piece is asked for.
			return (async function* () {
				if ((await $.fs.stat(path)).size < FS_READ_LIMIT) {
					yield await $.fs.read(path);
					return;
				}
				const printer = printerOf(path, (await $.env.get("OS")) === "Windows_NT");
				yield* stdoutPieces($.process.spawn(printer), printer);
			})();
		},
		async list(path) {
			try {
				return (await $.fs.list(path)).map(entry => ({
					name: entry.name,
					directory: entry.kind === "dir",
					modified: entry.kind === "file" ? entry.mtimeMs : 0,
				}));
			} catch (error) {
				if (!(await $.fs.exists(path))) return undefined;
				throw error;
			}
		},
		// Rejects when the program can't start or outlives timeoutMs (default 30 s, at most 10 min).
		run: (argv, options) => $.process.run(argv, { ...options }),
	};
}

/** The person's home, the session's project root (it follows /cd), and the plugin's folder. */
async function placeOf($: EngineInterface): Promise<Place> {
	const home = (await $.env.get("HOME")) ?? (await $.env.get("USERPROFILE"));
	if (home === undefined) throw new Error("neither HOME nor USERPROFILE is set");
	return { home, project: await $.session.root(), plugin: $.plugin.root };
}

export const register: Register = (on, options) => {
	// Claude Code reads plugin options from the person's settings only, never a project's.
	const choice = { person: options.folder };
	on("session.start", async ($, e, next) => {
		for (const spec of toolSpecs(operations)) await $.tool.register(spec);
		return next(e);
	});
	on("prompt.context", async ($, e, next) => {
		const r = await next(e);
		const rule = ruleText(await $.fs.read(`${$.plugin.root}/rules/piebird-threads.md`));
		// Claude Code asks for the block afresh at the start and after compaction or /clear: nothing was told yet.
		const at = { choice, told: { sinceCompaction: false, last: undefined }, now: Date.now() / 1000 };
		// A card that can't be read leaves the rule alone in the block.
		const card = await threadsUpdate(ioOf($), await placeOf($), at).catch(() => undefined);
		const text = joinText(card === undefined ? [rule] : [rule, card], "paragraph");
		return { ...r, blocks: [...r.blocks, contextBlock(PLUGIN, text)] };
	});
	on("tool.call", { tool: toolNames(PLUGIN, operations) }, async ($, e, next) => {
		const handlers = threadsHandlers(ioOf($), { place: await placeOf($), choice, now: () => Date.now() / 1000 });
		return (await dispatch(operations, handlers, e.tool, toolArguments(e))) ?? next(e);
	});
};
