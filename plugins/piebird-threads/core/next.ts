// A thread's `next` stays short: the next milestone or what the work waits on, one line of at
// most 100 characters holding one sentence or phrase. The detail goes to the thread's journal.md.
// The list refuses a `next` that breaks this, saying why, in place of the value.
import type { ModelText } from "../kit/core/model";
import { model } from "./model.gen";

export const NEXT_LIMIT = 100;

/** `next` as the front matter holds it: its first line, and whether the value goes on past it. */
export interface NextValue {
	readonly text: string;
	readonly broken: boolean;
}

// A sentence end with more after it: ". ", "? " or "! " inside the value, not at its end.
const SENTENCE_END = /[.!?]\s+\S/;

/** Why `next` is refused, or undefined when it is short enough to list. */
export function nextRefusal(next: NextValue): ModelText | undefined {
	if (next.broken || /[\r\n]/.test(next.text)) return model.text("next-line-break");
	const length = [...new Intl.Segmenter().segment(next.text)].length;
	if (length > NEXT_LIMIT) return model.text("next-too-long", { length });
	if (SENTENCE_END.test(next.text)) return model.text("next-sentences");
	return undefined;
}
