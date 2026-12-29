// A search with before/after: each match with the entries the flags render around it, as a page
// shows them; windows that overlap or touch are merged, and the whole stops at an entry boundary
// near half a page's cap, with the line of the next match left out to go on from.
import { joinText, type ModelText } from "../kit/core/model";
import { type Hit, snippet } from "./match";
import { model } from "./model.gen";
import { PAGE_CAP } from "./page";
import type { Phrases } from "./phrases";
import type { WindowRecord } from "./records";
import { formatEntry, type Rendered } from "./render";
import { joinItems } from "./text";

/** Characters a search with context shows at most: half a page, as a phrase can match everywhere. */
export const WINDOWS_CAP = PAGE_CAP / 2;

interface Placed {
	entry: Rendered;
	hit: Hit | undefined;
	/** Its place among the entries the flags render. */
	ordinal: number;
}

interface Shown extends Placed {
	block: ModelText;
}

interface Want {
	before: number;
	after: number;
	raw: boolean;
	/** The call that shows an entry whole, named where a part is cut. */
	whole: (line: number) => string;
}

export class Windows {
	readonly #windows: Shown[][] = [];
	/** The last entries not shown, up to `before` of them. */
	#ring: Placed[] = [];
	#ordinal = 0;
	#lastShown = -1;
	#afterLeft = 0;
	#size = 0;
	#full = false;
	#next: number | undefined;

	constructor(
		readonly want: Want,
		readonly phrases: Phrases,
	) {}

	/** The line of the first match the cap left out. */
	get next(): number | undefined {
		return this.#next;
	}

	add(entry: Rendered, hit: Hit | undefined): void {
		const placed = { entry, hit, ordinal: this.#ordinal++ };
		if (this.#full) {
			if (hit !== undefined) this.#next ??= entry.line;
		} else if (hit !== undefined) this.#open(placed);
		else if (this.#afterLeft > 0) {
			this.#afterLeft--;
			this.#show(placed);
		} else {
			this.#ring.push(placed);
			if (this.#ring.length > this.want.before) this.#ring.shift();
		}
	}

	/** A match with the entries before it: a window of its own, or more of the last one. */
	#open(match: Placed): void {
		const lead = [...this.#ring, match];
		const first = this.#ring[0] ?? match;
		this.#ring = [];
		if (first.ordinal !== this.#lastShown + 1) this.#windows.push([]);
		for (const placed of lead) {
			if (this.#show(placed)) continue;
			this.#next = match.entry.line;
			return;
		}
		this.#afterLeft = this.want.after;
	}

	/** Shows an entry unless the cap is reached; the first entry is always shown. */
	#show(placed: Placed): boolean {
		const block = this.#block(placed);
		const size = block.text.length + 2;
		if (this.#size > 0 && this.#size + size > WINDOWS_CAP) {
			this.#full = true;
			return false;
		}
		const shown = { ...placed, block };
		const window = this.#windows.at(-1);
		if (window === undefined) this.#windows.push([shown]);
		else window.push(shown);
		this.#size += size;
		this.#lastShown = placed.ordinal;
		return true;
	}

	/** The entry as a page shows it, with the match's snippet when the page cut it out. */
	#block({ entry, hit }: Placed): ModelText {
		if (this.want.raw) return model.text("raw-line", { raw: entry.raw });
		const shown = formatEntry(entry, this.want.whole);
		if (hit === undefined || this.phrases.firstIn(shown.text) !== undefined) return shown;
		return joinText([shown, model.text("find-cut-match", { snippet: snippet(hit).text })]);
	}

	/** The windows' lines and match lines, and the matches shown. */
	records(): { records: WindowRecord[]; hits: Hit[] } {
		const windows = this.#windows.filter(w => w.length > 0);
		const records = windows.map(w => ({
			lines: w.map(p => p.entry.line),
			matches: w.flatMap(p => (p.hit === undefined ? [] : [p.entry.line])),
		}));
		return { records, hits: windows.flat().flatMap(p => (p.hit === undefined ? [] : [p.hit])) };
	}

	/** The windows as printed: each under the lines of its matches; raw lines alone with raw. */
	text(): ModelText | undefined {
		const windows = this.#windows.filter(w => w.length > 0);
		if (windows.length === 0) return undefined;
		if (this.want.raw)
			return joinText(
				windows.flat().map(p => p.block),
				"line",
			);
		const shown = windows.map(w =>
			joinText([
				this.#header(w),
				joinText(
					w.map(p => p.block),
					"paragraph",
				),
			]),
		);
		return joinText(shown, "paragraph");
	}

	#header(window: Shown[]): ModelText {
		const hits = window.flatMap(p => (p.hit === undefined ? [] : [p.hit]));
		const lines = hits.map(hit =>
			this.phrases.several
				? model.text("find-line-phrase", { line: hit.entry.line, phrase: hit.found.phrase })
				: String(hit.entry.line),
		);
		return model.text("find-around", { count: hits.length, lines: joinItems(lines, "join-comma")?.text ?? "" });
	}
}
