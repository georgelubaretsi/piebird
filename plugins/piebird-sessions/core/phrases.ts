// The phrases a search looks for, case-insensitively: in what an entry shows, and in a journal's
// raw text, where a line is JSON and a phrase may be written escaped (a quote as \", a line end as
// \n), so a journal that doesn't hold one is passed over without parsing it. The raw text is
// checked with one case-insensitive pattern, which scans a piece about as fast as reading it, where
// lowercasing it first took four times as long.
import type { Opener } from "./formats/journal";

interface Phrase {
	/** As the caller gave it. */
	text: string;
	lower: string;
}

/** Where a phrase starts in a text, and which phrase it is. */
export interface Found {
	at: number;
	length: number;
	phrase: string;
}

const literal = (text: string) => text.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&");

export class Phrases {
	readonly #list: readonly Phrase[];
	/** Any phrase, as written or as a JSON string holds it. */
	readonly #raw: RegExp;
	/** The longest form of any phrase, for a match split between two pieces of a file. */
	readonly #longest: number;

	constructor(texts: readonly string[]) {
		this.#list = texts.map(text => ({ text, lower: text.toLowerCase() }));
		const forms = texts.flatMap(text => [text, JSON.stringify(text).slice(1, -1)]);
		this.#raw = new RegExp(forms.map(literal).join("|"), "iu");
		this.#longest = Math.max(1, ...forms.map(form => form.length));
	}

	/** More than one: each match names its phrase. */
	get several(): boolean {
		return this.#list.length > 1;
	}

	get texts(): readonly string[] {
		return this.#list.map(p => p.text);
	}

	/** The earliest match in `text`. */
	firstIn(text: string): Found | undefined {
		const lower = text.toLowerCase();
		let found: Found | undefined;
		for (const p of this.#list) {
			const at = lower.indexOf(p.lower);
			if (at >= 0 && (found === undefined || at < found.at)) found = { at, length: p.lower.length, phrase: p.text };
		}
		return found;
	}

	/** Whether a journal line holds a phrase anywhere in its JSON. */
	inRaw(raw: string): boolean {
		return this.#raw.test(raw);
	}

	/** Whether the file's text holds a phrase; reading stops at the first. */
	async inFile(open: Opener): Promise<boolean> {
		const keep = this.#longest - 1;
		let tail = "";
		for await (const piece of await open()) {
			// A match across the pieces' boundary is in the last piece's tail and this one's head.
			if (this.#raw.test(piece) || (keep > 0 && this.#raw.test(tail + piece.slice(0, keep)))) return true;
			tail = keep > 0 ? piece.slice(-keep) : "";
		}
		return false;
	}
}
