// How a plugin's tool looks in omp: in Tern (a native view: a head and a body of nodes, omp's
// `describeCall`/`describeResult`) and in a terminal (lines, omp's `renderCall`/`renderResult`).
// A tool without a view gets omp's generic card: its arguments as `name key=value`, lists as
// `[N items]`, and the result's text as it came. The build copies kit/ into each plugin that needs
// it (plugins/<name>/kit/); edit it in kit/.
//
// The nodes are plain objects in omp's wire format (`{k, p, c, key}`, omp's
// packages/tui/src/native/node.ts), built here rather than with omp's own helpers, which an
// extension can't import from omp's package root. Text that comes from outside (a web page's
// title) goes through `plain` first: a terminal would act on its control characters.

/** A span of styled text: `s` names a theme token (`muted`, `link`, `error`). */
export interface Span {
	readonly t: string;
	readonly s?: string;
	readonly href?: string;
}

/** A node of omp's native view. */
export interface ViewNode {
	readonly k: string;
	readonly p?: Readonly<Record<string, unknown>>;
	readonly c?: readonly ViewNode[];
	readonly key?: string;
}

/** A tool's head in Tern: its verb, the one argument that matters, and short facts after it. */
export interface ViewHead {
	readonly title: string;
	readonly target?: string;
	readonly targetKind?: "command" | "path" | "pattern" | "query" | "text";
	readonly meta?: readonly string[];
}

/** omp's NativeToolView, the part of it a plugin's view uses. */
export interface ToolView {
	readonly tool: ViewHead;
	readonly body?: readonly ViewNode[];
	readonly tone?: "warning" | "error";
	/** Frameless: a head line, the body disclosed under it. */
	readonly inline?: boolean;
}

/** A tool result as omp hands it to a view. */
export interface ViewResult {
	readonly content: readonly { readonly type: string; readonly text?: string }[];
	readonly details?: unknown;
	readonly isError?: boolean;
}

/** omp's Theme, the part of it a terminal view uses. */
export interface ViewTheme {
	fg(token: string, text: string): string;
	bold(text: string): string;
}

/** A terminal view: omp's Component, the part of it a plugin's view needs. */
export interface Lines {
	render(width: number): readonly string[];
	invalidate(): void;
}

/** How a tool looks in omp; each part is optional, and omp's generic card stands in for a missing one. */
export interface ToolLook {
	describeCall?(args: unknown): ToolView;
	describeResult?(result: ViewResult, options: unknown, args?: unknown): ToolView;
	renderCall?(args: unknown, options: unknown, theme: ViewTheme): Lines;
	renderResult?(result: ViewResult, options: { expanded?: boolean }, theme: ViewTheme, args?: unknown): Lines;
}

// C0 and C1 controls but tab and newline, and DEL: escape sequences, bells, cursor moves.
// oxlint-disable-next-line no-control-regex -- matching control characters is the point
const CONTROLS = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g;

/** `value` without control characters, which a terminal would act on. */
export function plain(value: string): string {
	return value.replace(CONTROLS, "");
}

export function span(t: string, s?: string, href?: string): Span {
	return { t: plain(t), ...(s === undefined ? {} : { s }), ...(href === undefined ? {} : { href }) };
}

export function node(
	k: string,
	p?: Readonly<Record<string, unknown>>,
	c?: readonly ViewNode[],
	key?: string,
): ViewNode {
	return {
		k,
		...(p === undefined ? {} : { p }),
		...(c === undefined ? {} : { c }),
		...(key === undefined ? {} : { key }),
	};
}

/** Text of spans; `lines` clamps it, `truncate: "end"` ends a cut line with an ellipsis. */
export function text(spans: readonly Span[], p?: Readonly<Record<string, unknown>>): ViewNode {
	return node("text", { ...p, spans });
}

/** A wrapped secondary line (`No results`), in the muted token unless `token` says otherwise. */
export function note(message: string, token = "muted"): ViewNode {
	return text([span(message, token)], { wrap: "word" });
}

/** A result's text, joined, as omp shows it when a view has nothing better. */
export function resultText(result: ViewResult): string {
	return plain(
		result.content
			.filter(block => block.type === "text")
			.map(block => block.text ?? "")
			.join("\n"),
	).trim();
}

/** The error a failed call came back with, as the body of its view. */
export function errorBody(result: ViewResult, fallback: string): ViewNode[] {
	return [text([span(resultText(result) || fallback, "error")], { wrap: "word", role: "omp.tool.error" })];
}

/** `line` cut to `width` columns, with an ellipsis when cut. Plain text: style it after. */
export function fit(line: string, width: number): string {
	if (width <= 0) return "";
	if (Bun.stringWidth(line) <= width) return line;
	let cut = "";
	for (const char of line) {
		if (Bun.stringWidth(`${cut}${char}…`) > width) break;
		cut += char;
	}
	return `${cut}…`;
}

/** A terminal view of the rows `rowsAt(width)` gives, kept until the width changes. */
export function lines(rowsAt: (width: number) => readonly string[]): Lines {
	let last: { width: number; rows: readonly string[] } | undefined;
	return {
		render(width) {
			if (last?.width !== width) last = { width, rows: rowsAt(width) };
			return last.rows;
		},
		invalidate() {
			last = undefined;
		},
	};
}
