// Matches in what the flags hide: a search counts them by where they are (the agent's messages
// when `user` hides them, tool calls' arguments or results, or elsewhere in the journal line), so
// "0 matches" doesn't read as "not in the session". Only items whose raw line holds a phrase are
// rendered again, so this costs little. session_read's own calls and results don't count (own.ts):
// the caller passes items without them, and a line naming session_read as its tool isn't counted
// as elsewhere.
import type { ModelText } from "../kit/core/model";
import type { Item } from "./journal";
import { type Hit, matchIn } from "./match";
import { model } from "./model.gen";
import { namesSessionRead } from "./own";
import type { Phrases } from "./phrases";
import type { HiddenRecord } from "./records";
import { type AskCalls, type Flags, renderItem } from "./render";
import { joinItems } from "./text";

type Where = "agent" | "tools";

/** The match in what `flags` render of the item, if any. */
function hitIn(item: Item, flags: Flags, asks: AskCalls, phrases: Phrases): Hit | undefined {
	const entry = renderItem(item, { ...flags, force: false }, asks);
	return entry === undefined ? undefined : matchIn(entry, phrases);
}

/** Each flag the hidden places need, added in turn to what `flags` show, with what it uncovers. */
function wider(flags: Flags): [Where, Flags][] {
	const views: [Where, Flags][] = [];
	let view = flags;
	const widen = (where: Where, change: Partial<Flags>) => {
		view = { ...view, ...change };
		views.push([where, view]);
	};
	if (view.user) widen("agent", { user: false });
	if (!view.tools) widen("tools", { tools: true });
	return views;
}

export class Hidden {
	readonly #counts: Record<Where, number> = { agent: 0, tools: 0 };
	/** Lines whose JSON holds a phrase that no flag shows (a title, an entry no reader shows). */
	#elsewhere = 0;
	#firstElsewhere = 0;
	#elsewhereLine = 0;
	#first: Hit | undefined;
	readonly #views: [Where, Flags][];

	constructor(
		readonly flags: Flags,
		readonly phrases: Phrases,
	) {
		this.#views = wider(flags);
	}

	/** Notes an item the flags render no match in. */
	note(item: Item, asks: AskCalls): void {
		if (!this.phrases.inRaw(item.raw)) return;
		for (const [where, view] of this.#views) {
			const hit = hitIn(item, view, asks, this.phrases);
			if (hit === undefined) continue;
			this.#counts[where]++;
			this.#first ??= hit;
			return;
		}
		// A line standing for several entries is counted once.
		if (this.#elsewhereLine === item.line || namesSessionRead(item.raw)) return;
		if (this.#elsewhere++ === 0) this.#firstElsewhere = item.line;
		this.#elsewhereLine = item.line;
	}

	get total(): number {
		return this.#counts.agent + this.#counts.tools + this.#elsewhere;
	}

	/** The first hidden match a flag would show. */
	get first(): Hit | undefined {
		return this.#first;
	}

	get record(): HiddenRecord {
		return { ...this.#counts, elsewhere: this.#elsewhere };
	}

	/** One line naming each count with what shows it; undefined when nothing is hidden. */
	line(): ModelText | undefined {
		const user = this.flags.user ? "yes" : "no";
		const { agent, tools } = this.#counts;
		const counts: ModelText[] = [];
		if (agent > 0) counts.push(model.text("find-hidden-agent", { count: agent }));
		if (tools > 0) counts.push(model.text("find-hidden-tools", { count: tools, user }));
		if (this.#elsewhere > 0)
			counts.push(model.text("find-hidden-elsewhere", { count: this.#elsewhere, line: this.#firstElsewhere }));
		const joined = joinItems(counts, "join-dot");
		return joined === undefined ? undefined : model.text("find-hidden", { counts: joined.text });
	}
}
