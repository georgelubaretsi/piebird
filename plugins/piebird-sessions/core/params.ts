// The read operation's arguments, checked, and the next calls an output suggests.
import type { ModelText } from "../kit/core/model";
import { asObject } from "./json";
import { model } from "./model.gen";
import type { Call } from "./records";
import type { Flags } from "./render";
import { ReadError } from "./text";

export interface ReadParams {
	/** Omitted: list this project's sessions. */
	session?: string;
	line?: number;
	before?: number;
	after?: number;
	/** One phrase, or several: an entry matches when it holds any. */
	find?: string | readonly string[];
	user?: boolean;
	tools?: boolean;
	raw?: boolean;
}

const COUNTS: readonly ("line" | "before" | "after")[] = ["line", "before", "after"];
const FLAGS: readonly ("user" | "tools" | "raw")[] = ["user", "tools", "raw"];

type Kind = "text" | "phrases" | "count" | "flag";

function bad(name: string, kind: Kind): ReadError {
	return new ReadError("bad-argument", model.text("error-bad-argument", { name, kind }));
}

const isText = (value: unknown): value is string => typeof value === "string";
const isPhrases = (value: unknown): value is string | readonly string[] =>
	isText(value) || (Array.isArray(value) && value.length > 0 && value.every(isText));
const isCount = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value >= 1;
const isFlag = (value: unknown): value is boolean => typeof value === "boolean";

/** The argument `name` when given; one of another kind throws. */
function checked<T>(
	fields: Readonly<Record<string, unknown>>,
	name: string,
	kind: Kind,
	ok: (value: unknown) => value is T,
): T | undefined {
	const value = fields[name];
	if (value === undefined) return undefined;
	if (!ok(value)) throw bad(name, kind);
	return value;
}

/** The arguments as the caller sent them, checked against what each takes. */
export function readParams(input: unknown): ReadParams {
	const fields = asObject(input) ?? {};
	const params: ReadParams = {};
	const session = checked(fields, "session", "text", isText);
	if (session !== undefined) params.session = session;
	const find = checked(fields, "find", "phrases", isPhrases);
	if (find !== undefined) params.find = find;
	for (const name of COUNTS) {
		const value = checked(fields, name, "count", isCount);
		if (value !== undefined) params[name] = value;
	}
	for (const name of FLAGS) {
		const value = checked(fields, name, "flag", isFlag);
		if (value !== undefined) params[name] = value;
	}
	return params;
}

export function flagsOf(params: ReadParams): Flags {
	return {
		user: params.user === true,
		tools: params.tools === true,
		raw: params.raw === true,
	};
}

/** The phrases `find` names: one, or several. */
export function phrasesOf(params: ReadParams): readonly string[] {
	const { find } = params;
	if (find === undefined) return [];
	return typeof find === "string" ? [find] : find;
}

/** A call for the same session with the same flags, as arguments: the reader's next step. */
export function callOf(params: ReadParams, change: Pick<ReadParams, "line" | "before" | "after" | "find">): Call {
	const flags = Object.entries(flagsOf(params)).filter(([, on]) => on);
	const call = { session: params.session, ...change, ...Object.fromEntries(flags) };
	return Object.fromEntries(Object.entries(call).filter(([, value]) => value !== undefined));
}

/** A call as the text prints it. */
export function callText(call: Call): ModelText {
	return model.text("next-call", { arguments: JSON.stringify(call) });
}

/** A call for the same session with the same flags, as the text prints it. */
export function nextCall(
	params: ReadParams,
	change: Pick<ReadParams, "line" | "before" | "after" | "find">,
): ModelText {
	return callText(callOf(params, change));
}
