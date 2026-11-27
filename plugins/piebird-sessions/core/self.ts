// The agent's own session: no agent tells the model its session id, so a line names it (id,
// journal, the session it was forked from or, for a subagent, runs under) for the agent to read
// or cite it with session_read.
import type { ModelText } from "../kit/core/model";
import { shortId } from "./lookup";
import { model } from "./model.gen";
import { shownPath } from "./text";

/** What a branch entry looks like to the check for an earlier line (omp's session entries). */
export interface BranchEntry {
	type: string;
	customType?: string;
	content?: unknown;
}

/** The `customType` of omp's message carrying the line; omp shows it as the card's heading. */
export const SELF_TYPE = "sessions.self";

/**
 * The id in a journal's path (both `/` and `\` separate its folders), or `ref` when it is an id;
 * short where outputs shorten it (lookup.ts `shortId`).
 */
function idOf(ref: string): string {
	const id = /[\\/]/.test(ref)
		? ref
				.replace(/^.*[\\/]/, "")
				.replace(/\.jsonl$/, "")
				.replace(/^.*_/, "")
		: ref;
	return shortId(id) ?? id;
}

/**
 * The line for a session. `parent` is an id after a fork or move, or the source journal's path for
 * a branched omp session. A subagent's `parent` is the journal or id of the session it runs
 * under, and the subagent is named by its journal's name, which session_read takes (omp's
 * subagent journal is `<Name>.jsonl`; the id in its header finds nothing).
 */
export function selfLine(
	at: { id: string; file: string; parent?: string; subagent?: boolean },
	home: string,
): ModelText {
	const journal = shownPath(at.file, home);
	if (at.parent === undefined) return model.text("self", { id: idOf(at.id), journal });
	const parent = idOf(at.parent);
	if (!at.subagent) return model.text("self-forked", { id: idOf(at.id), journal, parent });
	return model.text("self-subagent", { name: idOf(at.file), journal, parent });
}

/**
 * Whether the line is new in this branch: a fork or a move to a new file changes it, and a
 * compaction drops the last one. Read on every attempt, as omp may discard a message and ask again.
 */
export function isNewIn(text: ModelText, branch: readonly BranchEntry[]): boolean {
	let last: unknown;
	for (const entry of branch) {
		if (entry.type === "compaction") last = undefined;
		else if (entry.type === "custom_message" && entry.customType === SELF_TYPE) last = entry.content;
	}
	return text.text !== last;
}
