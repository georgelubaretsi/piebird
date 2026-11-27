// The read operation: a line with what it relates to (line alone), a page around a line (before,
// after, or any flag), a search (find), or without a session this project's sessions (with find,
// a search across them).
import type { Io } from "../kit/core/io";
import type { ModelText } from "../kit/core/model";
import type { Handler } from "../kit/core/operations";
import { citeLine } from "./cite";
import { findEntries } from "./find";
import { Journal } from "./journal";
import { type ListSource, listSessions } from "./list";
import { openerOf, resolveSession, sessionIdOf, shortId } from "./lookup";
import { model } from "./model.gen";
import { PAGE, pageEntries } from "./page";
import { type ReadParams, readParams } from "./params";
import type { Read } from "./records";
import { searchSessions } from "./search";
import { ReadError, shownPath } from "./text";

export interface ReadContext {
	/** Folders searched for a session id: every agent's journals, and this session's folder. */
	roots: readonly string[];
	/** Where this project's sessions are, for a call without a session. */
	list: ListSource;
	home: string;
}

function check(params: ReadParams): void {
	if (params.user === true && params.tools === true)
		throw new ReadError("user-with-details", model.text("error-user-with-details"));
}

/** Without a session: the sessions, or with find a search across them, which takes no line. */
async function withoutSession(io: Io, params: ReadParams, context: ReadContext): Promise<Read> {
	const { session: _, find, ...rest } = params;
	const extra = find === undefined ? Object.values(rest).some(value => value !== undefined) : rest.line !== undefined;
	if (extra) throw new ReadError("list-with-params", model.text("error-list-with-params"));
	if (find === undefined) return listSessions(io, context.list, context.home);
	check(params);
	return searchSessions(io, params, context.list, context.home);
}

/** A line without before or after (raw aside): that entry whole, with what it relates to. */
function citesLine(params: ReadParams): params is ReadParams & { line: number } {
	const plain = params.before === undefined && params.after === undefined;
	return params.line !== undefined && plain && params.raw !== true;
}

/** How outputs on a journal name it: its path, and the session as their calls and heading give it. */
interface Named {
	/** The session in the calls an output suggests: a short id where it finds the journal. */
	session: string;
	/** The journal's path, `~` for home: a line alone shows it, for jq or python over the file. */
	path: ModelText;
	/** What pages and searches start with: the short session id, or the path. */
	heading: ModelText;
}

function named(file: string, given: string, context: ReadContext): Named {
	const id = sessionIdOf(file.replace(/^.*[\\/]/, ""));
	const short = id === undefined ? undefined : shortId(id);
	// A short id finds the journal only under the folders searched for one.
	const findable = short !== undefined && context.roots.some(root => file.startsWith(`${root}/`)) ? short : undefined;
	const path = model.text("journal-file", { file: shownPath(file, context.home) });
	return {
		session: findable !== undefined && given.length > findable.length ? findable : given,
		path,
		heading: findable === undefined ? path : model.text("journal-session", { id: findable }),
	};
}

/** The operation's text for `params`, and its records (records.ts). Only reads journals. */
export async function readSession(io: Io, params: ReadParams, context: ReadContext): Promise<Read> {
	if (params.session === undefined) return withoutSession(io, params, context);
	check(params);
	const file = await resolveSession(io, params.session, context);
	const name = named(file, params.session, context);
	const shown = { ...params, session: name.session };
	const journal = new Journal(file, openerOf(io, file));
	try {
		if (shown.find !== undefined) return await findEntries(journal, shown, name.heading);
		if (citesLine(shown)) return await citeLine(journal, shown, name.path);
		// Without a line: before alone reads the session's last entries; otherwise a page from the
		// start, of after entries (5 by default), and before's too when both are given.
		if (shown.line !== undefined || (shown.before !== undefined && shown.after === undefined))
			return await pageEntries(journal, shown, name.heading);
		const after = (shown.after ?? PAGE) + (shown.before ?? 0);
		return await pageEntries(journal, { ...shown, before: undefined, after }, name.heading);
	} finally {
		await journal.close();
	}
}

/** The read operation's handler, for the session `context` describes. */
export function readHandler(io: Io, context: ReadContext): Handler {
	return async input => {
		try {
			const params = readParams(input);
			const { text, data } = await readSession(io, params, context);
			return { ok: true, text, data };
		} catch (error) {
			if (error instanceof ReadError) return { ok: false, error: error.id, text: error.said };
			throw error;
		}
	};
}
