// What the main agent is told about the project's threads, and when: one short card, with the
// counts and the latest change, at the session's start and once after each compaction; never again
// because a thread changed, since threads_list and threads_show (tools.ts) give the rest on demand.
// A folder without open threads gets a line saying so; once nothing names a threads folder any
// more, a line says what it was told earlier no longer applies. An agent with no rules of its own
// gets the plugin's rule with the card.
import type { Io, Place } from "../kit/core/io";
import type { ModelText } from "../kit/core/model";
import type { AgentChoice } from "../kit/core/settings";
import type { ThreadsFolder } from "./folder";
import type { Threads } from "./list";
import { parseRule } from "../kit/core/rules";
import { coarseAge } from "./age";
import { threadsFolder } from "./folder";
import { readThreads } from "./list";
import { model } from "./model.gen";

/** What the agent was told about threads in this branch. */
export interface Told {
	/** Whether a threads message was sent since the branch's last compaction (or its start). */
	readonly sinceCompaction: boolean;
	/** The last threads message in the whole branch, compactions included; undefined for none. */
	readonly last: unknown;
}

/** The card, or the line saying there are no open threads, for the threads read from `folder`. */
export function cardText(folder: ThreadsFolder, read: Threads, now: number): ModelText {
	const open = read.threads.filter(t => !t.dormant);
	const dormant = read.threads.length - open.length;
	if (open.length === 0 && read.unreadable.length === 0) return model.text("none", { folder: folder.name, dormant });
	const latest = Math.max(...open.map(t => t.time));
	return model.text("card", {
		folder: folder.name,
		open: open.length,
		waiting: open.filter(t => t.questions > 0).length,
		dormant,
		unreadable: read.unreadable.length,
		latest: open.length === 0 ? "none" : coarseAge(latest, now).text,
	});
}

/**
 * What to tell the agent now, given what it was told in its branch, or undefined for nothing. `now`
 * is seconds since the epoch.
 */
export async function threadsUpdate(
	io: Io,
	place: Place,
	at: { readonly choice?: AgentChoice; readonly told: Told; readonly now: number },
): Promise<ModelText | undefined> {
	if (at.told.sinceCompaction) return undefined;
	const folder = await threadsFolder(io, place, at.choice);
	if (folder === undefined) {
		// A card sent earlier must not stay the latest word once nothing names its folder.
		const gone = model.text("no-folder");
		return at.told.last === undefined || at.told.last === gone.text ? undefined : gone;
	}
	return cardText(folder, await readThreads(io, folder, at.now), at.now);
}

/** A rule file's body, as omp gives an always-applied rule: front matter left out. */
export function ruleText(markdown: string): ModelText {
	return model.text("rule", { body: parseRule("threads", markdown).body });
}
