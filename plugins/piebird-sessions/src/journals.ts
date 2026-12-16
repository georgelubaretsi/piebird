// Where a subagent's journal sits in omp: in the folder of the session it runs under, named as
// that session's journal without `.jsonl` (`<time>_<id>/<name>.jsonl`), nested again for a
// subagent's subagent.
import { existsSync } from "node:fs";
import { dirname } from "node:path";

/** Session folders inside session folders followed up at most, as omp does for its breadcrumbs. */
const NESTING_LIMIT = 8;

/**
 * The topmost journal above the journals in `folder` (none when `folder` isn't a session's own),
 * and the folder holding it: the project's sessions folder.
 */
export function journalAbove(folder: string): { readonly top?: string; readonly folder: string } {
	let top: string | undefined;
	let at = folder;
	for (let depth = 0; depth < NESTING_LIMIT && existsSync(`${at}.jsonl`); depth++) {
		top = `${at}.jsonl`;
		at = dirname(at);
	}
	return { ...(top === undefined ? {} : { top }), folder: at };
}
