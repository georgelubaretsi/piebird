// piebird-threads in omp: a card on the project's threads in front of the main agent, as a message
// shown in the chat before its first prompt and before the first prompt after each compaction
// (core/update.ts), and the threads_list and threads_show tools (core/tools.ts), found through tool
// search. Subagents get no card. Its rule, which omp reads from rules/, points the agent to the
// threads skill.
import type { ExtensionAPI, ExtensionContext } from "@oh-my-pi/pi-coding-agent";
import type { Told } from "../core/update";
import type { AgentChoice } from "../kit/core/settings";
import { join } from "node:path";
import { PLUGIN } from "../core/folder";
import { operations } from "../core/operations.gen";
import { threadsHandlers } from "../core/tools";
import { threadsUpdate } from "../core/update";
import { bunIo } from "../kit/bun/io";
import { ompPlace } from "../kit/omp/io";
import { ompChoices } from "../kit/omp/settings";
import { registerOperations } from "../kit/omp/tools";

/** The `customType` of the message; omp shows it in the chat as the card's heading. */
export const THREADS_TYPE = "threads";

/** The fields of a session entry the hook looks at. */
interface BranchEntry {
	readonly type: string;
	readonly customType?: string;
	readonly content?: unknown;
}

/** What the branch told the agent about threads: since its last compaction, and last of all. */
export function toldIn(branch: readonly BranchEntry[]): Told {
	let sinceCompaction = false;
	let last: unknown;
	for (const entry of branch) {
		if (entry.type === "compaction") sinceCompaction = false;
		else if (entry.type === "custom_message" && entry.customType === THREADS_TYPE) {
			sinceCompaction = true;
			last = entry.content;
		}
	}
	return { sinceCompaction, last };
}

/** The threads folder omp's own plugin settings choose for a session working in `cwd`. */
function choiceOf(cwd: string): AgentChoice {
	const omp = ompChoices(PLUGIN, cwd);
	return { person: omp.person.folder, project: omp.project.folder };
}

export default function threads(pi: ExtensionAPI): void {
	const io = bunIo();
	const plugin = join(import.meta.dir, "..");
	// The branch is read on every attempt: omp may discard a returned message (retry, abort) and ask again.
	pi.on("before_agent_start", async (_event, ctx) => {
		if (ctx.agent.kind !== "main") return undefined;
		try {
			const at = {
				choice: choiceOf(ctx.cwd),
				told: toldIn(ctx.sessionManager.getBranch()),
				now: Date.now() / 1000,
			};
			const text = await threadsUpdate(io, ompPlace(ctx, plugin), at);
			return text === undefined
				? undefined
				: { message: { customType: THREADS_TYPE, content: text.text, display: true } };
		} catch (error) {
			pi.logger.warn("threads plugin failed", { error: String(error) });
			return undefined;
		}
	});
	registerOperations(pi, operations, (ctx: ExtensionContext) =>
		threadsHandlers(io, { place: ompPlace(ctx, plugin), choice: choiceOf(ctx.cwd), now: () => Date.now() / 1000 }),
	);
}
