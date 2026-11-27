// A match in an entry, and the snippet a search shows of it.
import type { ModelText } from "../kit/core/model";
import { model } from "./model.gen";
import type { Found, Phrases } from "./phrases";
import type { MatchRecord } from "./records";
import { entryHeader, type Rendered } from "./render";

/** Characters of context on each side of a match. */
const SNIPPET_CONTEXT = 120;

/** A match in an entry: the entry, its text as searched, and where the phrase is. */
export interface Hit {
	entry: Rendered;
	text: string;
	found: Found;
}

/** The match in an entry, if any: its parts are searched one after another. */
export function matchIn(entry: Rendered, phrases: Phrases): Hit | undefined {
	const text = entry.parts.map(part => part.text.text).join("\n");
	const found = phrases.firstIn(text);
	return found === undefined ? undefined : { entry, text, found };
}

/** The match with some context on each side, its whitespace folded. */
export function snippet({ text, found }: Hit): ModelText {
	const start = Math.max(0, found.at - SNIPPET_CONTEXT);
	const end = Math.min(text.length, found.at + found.length + SNIPPET_CONTEXT);
	return model.text("find-snippet", {
		start: start > 0 ? "cut" : "whole",
		snippet: text.slice(start, end).replace(/\s+/g, " "),
		end: end < text.length ? "cut" : "whole",
	});
}

/** A match's entry header, naming its phrase when the search has several. */
export function matchHeader({ entry, found }: Hit, phrases: Phrases): ModelText {
	const header = entryHeader(entry.line, entry.kind, entry.timestamp);
	if (!phrases.several) return header;
	return model.text("join-dot", { a: header.text, b: model.text("find-phrase", { phrase: found.phrase }).text });
}

/** A match as records name it; `withSnippet` where the output shows its snippet. */
export function matchRecord(hit: Hit, withSnippet: boolean): MatchRecord {
	return {
		line: hit.entry.line,
		kind: hit.entry.entryKind,
		timestamp: hit.entry.timestamp || null,
		snippet: withSnippet ? snippet(hit).text : null,
		phrase: hit.found.phrase,
	};
}
